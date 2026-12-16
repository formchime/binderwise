/**
 * RTF → intermediate paragraphs → Markdown. Pure (no obsidian import), so it runs in Node tests.
 * Covers what Scrivener 2 and 3 write: Cocoa RTF (Mac) and Windows RTF, code pages, \u escapes,
 * bold/italic/underline/strike, lists (\listtext / \pntext), stylesheet headings, hyperlinks,
 * Scrivener internal links (scrivlnk://), linked comments (scrivcmt://), RTF footnotes and annotations,
 * Scrivener 3 inline annotations and inline footnotes, and embedded PNG/JPEG pictures.
 */

export interface Run {
	text: string;
	b?: boolean; i?: boolean; u?: boolean; s?: boolean;
	/** http(s)/mailto link, Scrivener internal link (scrivlnk), or linked comment (scrivcmt). */
	link?: { kind: 'url' | 'item' | 'comment'; target: string };
	/** Non-text tokens. */
	token?: { kind: 'footnote'; paras: Para[] } | { kind: 'annotation'; text: string } | { kind: 'image'; index: number };
}

export interface Para { runs: Run[]; list?: { ordered: boolean; level: number }; heading?: number }

export interface RtfImage { index: number; ext: 'png' | 'jpg' | 'gif' | 'tif' | 'bmp'; data?: Uint8Array; fileName?: string }

export interface RtfDoc { paras: Para[]; images: RtfImage[]; unsupportedImages: number }

/* Private-use markers for Scrivener 3 inline annotations / footnotes, which Scrivener stores as escaped text. */
const ANN_OPEN = '\uE001', ANN_CLOSE = '\uE002', FN_OPEN = '\uE003', FN_CLOSE = '\uE004';

/** Scrivener 3 keeps inline notes as literal text such as {\Scrv_annot \color={…} \text=…\end_Scrv_annot}. */
export function preprocessScrivenerMarkup(src: string): string {
	return src
		.replace(/\\\{\\\\Scrv_annot\b[\s\S]*?\\\\text=/g, '\\u57345?')
		.replace(/\\\\end_Scrv_annot\\\}/g, '\\u57346?')
		.replace(/\\\{\\\\Scrv_fn=/g, '\\u57347?')
		.replace(/\\\\end_Scrv_fn\\\}/g, '\\u57348?')
		// A second form seen in some files: {\Scrv_annot\id1}text{\Scrv_annot_end}.
		.replace(/\{\\Scrv_annot\b[^{}]*\}/g, '\\u57345?')
		.replace(/\{\\Scrv_annot_end\b[^{}]*\}/g, '\\u57346?')
		.replace(/\{\\Scrv_fn\b[^{}]*\}/g, '\\u57347?')
		.replace(/\{\\Scrv_fn_end\b[^{}]*\}/g, '\\u57348?');
}

const CP1252: Record<number, number> = {
	0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030,
	0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022,
	0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};

const CODEPAGES: Record<number, string> = {
	932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251', 1253: 'windows-1253',
	1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258', 874: 'windows-874',
	10000: 'macintosh', 437: 'ibm866',
};

function decodeBytes(bytes: number[], cp: number): string {
	if (!bytes.length) return '';
	if (cp === 1252 || cp === 0 || !CODEPAGES[cp]) return bytes.map((b) => String.fromCharCode(CP1252[b] ?? b)).join('');
	try { return new TextDecoder(CODEPAGES[cp]).decode(new Uint8Array(bytes)); } catch { return bytes.map((b) => String.fromCharCode(CP1252[b] ?? b)).join(''); }
}

const SKIP_DEST = new Set(['fonttbl', 'colortbl', 'expandedcolortbl', 'info', 'listtable', 'listoverridetable', 'generator', 'header', 'headerl',
	'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'xmlnstbl', 'rsidtbl', 'themedata', 'colorschememapping', 'latentstyles',
	'datastore', 'mmathPr', 'filetbl', 'revtbl', 'pgdsctbl', 'operator', 'company', 'title', 'author', 'creatim', 'revtim', 'nonshppict',
	'atnid', 'atnauthor', 'atndate', 'atnref', 'bkmkstart', 'bkmkend', 'fldtype', 'objdata', 'objclass', 'shpinst', 'sp', 'userprops', 'docvar',
	'blipuid', 'passwordhash', 'pnseclvl', 'listpicture', 'ftnsep', 'ftnsepc', 'aftnsep', 'aftnsepc', 'pgptbl', 'wgrffmtfilter', 'shppict_dummy']);

interface State {
	b: boolean; i: boolean; u: boolean; s: boolean; uc: number;
	dest: 'text' | 'skip' | 'fldinst' | 'fldrslt' | 'listtext' | 'pict' | 'stylesheet' | 'style' | 'nextgraphic' | 'footnote' | 'annotation';
	link?: Run['link'];
	fieldInst?: { text: string };
	pict?: { hex: string[]; ext: RtfImage['ext'] | null };
	style?: { num: number; name: string };
	graphic?: { name: string };
	firstInGroup: boolean;
	builderDepth: number;
	capture?: { text: string };
}

class Builder {
	paras: Para[] = [];
	cur: Para = { runs: [] };
	pendingList: { ordered: boolean; level: number } | undefined;
	listLevel = 0;
	style = -1;
	add(run: Run) {
		const last = this.cur.runs[this.cur.runs.length - 1];
		if (!run.token && last && !last.token && last.b === run.b && last.i === run.i && last.u === run.u && last.s === run.s && sameLink(last.link, run.link)) last.text += run.text;
		else this.cur.runs.push(run);
	}
	endPara(headingFor: (s: number) => number | undefined) {
		if (this.pendingList) this.cur.list = this.pendingList;
		const h = headingFor(this.style);
		if (h) this.cur.heading = h;
		this.paras.push(this.cur);
		this.cur = { runs: [] };
		this.pendingList = undefined;
	}
	finish(headingFor: (s: number) => number | undefined): Para[] {
		if (this.cur.runs.length) this.endPara(headingFor);
		return this.paras;
	}
}

const sameLink = (a?: Run['link'], b?: Run['link']) => (!a && !b) || (!!a && !!b && a.kind === b.kind && a.target === b.target);

function linkFromInst(inst: string): Run['link'] | undefined {
	const m = /HYPERLINK\s+(?:\\l\s+)?"([^"]*)"/i.exec(inst) || /HYPERLINK\s+(\S+)/i.exec(inst);
	if (!m) return undefined;
	const url = m[1].trim();
	let r = /^scrivlnk:\/\/(.+)$/i.exec(url) || /^x-scrivener-item:\/\/+(?:[^/]*\/)*?([0-9A-F-]{8,}|\d+)$/i.exec(url);
	if (r) return { kind: 'item', target: r[1].replace(/\/$/, '') };
	r = /^scrivcmt:\/\/(.+)$/i.exec(url);
	if (r) return { kind: 'comment', target: r[1].replace(/\/$/, '') };
	if (/^(https?:|mailto:|ftp:|obsidian:)/i.test(url)) return { kind: 'url', target: url };
	return undefined;
}

/** Parses RTF source (as a latin-1 string of the file bytes). Never throws on malformed input. */
export function parseRtf(input: string): RtfDoc {
	const src = preprocessScrivenerMarkup(input);
	const images: RtfImage[] = [];
	let unsupportedImages = 0;
	let codepage = 1252;
	const styles = new Map<number, string>();
	const headingFor = (s: number) => {
		const name = styles.get(s);
		if (!name) return undefined;
		const m = /^\s*heading\s*(\d)/i.exec(name) || /^\s*(?:title)\s*$/i.exec(name);
		if (!m) return undefined;
		return m[1] ? Math.min(6, Math.max(1, Number(m[1]))) : 1;
	};
	const builders: Builder[] = [new Builder()];
	const top = () => builders[builders.length - 1];
	let st: State = { b: false, i: false, u: false, s: false, uc: 1, dest: 'text', firstInGroup: false, builderDepth: 0 };
	const stack: State[] = [];
	let bytes: number[] = [];
	let skipFallback = 0;

	const emitText = (t: string) => {
		if (!t) return;
		switch (st.dest) {
			case 'text': case 'fldrslt': case 'footnote': case 'annotation':
				if (st.dest === 'annotation') { st.capture!.text += t; return; }
				top().add({ text: t, b: st.b || undefined, i: st.i || undefined, u: st.u || undefined, s: st.s || undefined, link: st.link });
				return;
			case 'fldinst': st.fieldInst!.text += t; return;
			case 'listtext': st.capture!.text += t; return;
			case 'style': st.style!.name += t; return;
			case 'nextgraphic': st.graphic!.name += t; return;
			default: return;
		}
	};
	const flush = () => { if (bytes.length) { emitText(decodeBytes(bytes, codepage)); bytes = []; } };
	const plainChar = (c: string) => {
		if (skipFallback > 0) { skipFallback--; return; }
		if (st.dest === 'pict') { if (/[0-9a-fA-F]/.test(c)) st.pict!.hex.push(c); return; }
		emitText(c);
	};

	const openGroup = () => {
		flush();
		stack.push(st);
		st = { ...st, firstInGroup: true, capture: st.capture, fieldInst: st.dest === 'fldinst' ? st.fieldInst : undefined };
		if (st.dest === 'stylesheet') { st.dest = 'style'; st.style = { num: 0, name: '' }; }
	};
	const closeGroup = () => {
		flush();
		const closing = st;
		const parent = stack.pop();
		if (!parent) return;
		if (closing.dest === 'pict' && closing.pict && !(parent.dest === 'pict')) {
			if (closing.pict.ext && closing.pict.hex.length) {
				const hex = closing.pict.hex.join('');
				const data = new Uint8Array(Math.floor(hex.length / 2));
				for (let k = 0; k < data.length; k++) data[k] = parseInt(hex.slice(k * 2, k * 2 + 2), 16);
				const index = images.length;
				images.push({ index, ext: closing.pict.ext, data });
				st = parent;
				if (st.dest === 'text' || st.dest === 'fldrslt' || st.dest === 'footnote') top().add({ text: '', token: { kind: 'image', index } });
				return;
			}
			unsupportedImages++;
		}
		if (closing.dest === 'nextgraphic' && closing.graphic && parent.dest !== 'nextgraphic') {
			const name = closing.graphic.name.trim();
			const ext = (/\.(png|jpe?g|gif|tiff?|bmp)$/i.exec(name)?.[1] ?? '').toLowerCase().replace('jpeg', 'jpg').replace('tiff', 'tif') as RtfImage['ext'];
			st = parent;
			if (name && ext) {
				const index = images.length;
				images.push({ index, ext, fileName: name });
				top().add({ text: '', token: { kind: 'image', index } });
			} else unsupportedImages++;
			return;
		}
		if (closing.dest === 'style' && closing.style && parent.dest === 'stylesheet') {
			const name = closing.style.name.replace(/;\s*$/, '').trim();
			if (name) styles.set(closing.style.num, name);
		}
		if (closing.dest === 'listtext' && closing.capture && parent.dest !== 'listtext') {
			const t = closing.capture.text.replace(/\t/g, ' ').trim();
			const ordered = /^[(]?[0-9a-zA-Z]{1,4}[.)]$/.test(t) && !/^[\u2022\u25E6\u25AA\u25CF\u2043\u2219\-–*•◦▪●]$/.test(t);
			top().pendingList = { ordered, level: top().listLevel };
		}
		if (closing.dest === 'footnote' && parent.dest !== 'footnote') {
			const b = builders.pop()!;
			const paras = b.finish(headingFor).filter((p) => p.runs.length);
			st = parent;
			top().add({ text: '', token: { kind: 'footnote', paras } });
			return;
		}
		if (closing.dest === 'annotation' && parent.dest !== 'annotation' && closing.capture) {
			const t = closing.capture.text.trim();
			st = parent;
			if (t) top().add({ text: '', token: { kind: 'annotation', text: t } });
			return;
		}
		st = parent;
	};

	const control = (word: string, param: number | null) => {
		const first = st.firstInGroup;
		st.firstInGroup = false;
		if (word !== 'u' && word !== 'uc') { /* keep */ }
		if (st.dest === 'skip') return;
		if (st.dest === 'pict') {
			if (word === 'pngblip') st.pict!.ext = 'png';
			else if (word === 'jpegblip') st.pict!.ext = 'jpg';
			else if (word === 'bin' && param) { skipFallback = 0; }
			return;
		}
		if (st.dest === 'style') { if ((word === 's' || word === 'cs' || word === 'ds' || word === 'ts') && param !== null && first !== undefined) st.style!.num = word === 's' ? param : -1 - param; return; }
		switch (word) {
			case 'ansicpg': if (param) codepage = param; return;
			case 'mac': codepage = 10000; return;
			case 'par': case 'sect': case 'page':
				flush();
				if (st.dest === 'text' || st.dest === 'fldrslt' || st.dest === 'footnote') top().endPara(headingFor);
				else if (st.dest === 'annotation') st.capture!.text += '\n';
				return;
			case 'line': flush(); emitText('\n'); return;
			case 'tab': flush(); emitText('\t'); return;
			case 'emdash': flush(); emitText('\u2014'); return;
			case 'endash': flush(); emitText('\u2013'); return;
			case 'bullet': flush(); emitText('\u2022'); return;
			case 'lquote': flush(); emitText('\u2018'); return;
			case 'rquote': flush(); emitText('\u2019'); return;
			case 'ldblquote': flush(); emitText('\u201C'); return;
			case 'rdblquote': flush(); emitText('\u201D'); return;
			case 'u': {
				flush();
				let code = param ?? 0;
				if (code < 0) code += 65536;
				const ch = String.fromCharCode(code);
				if (ch === ANN_OPEN) { st = startAnnotation(st); }
				else if (ch === ANN_CLOSE) { if (st.dest === 'annotation') endAnnotation(); }
				else if (ch === FN_OPEN) { startInlineFootnote(); }
				else if (ch === FN_CLOSE) { endInlineFootnote(); }
				else emitText(ch);
				skipFallback = st.uc;
				return;
			}
			case 'uc': st.uc = param ?? 1; return;
			case 'b': flush(); st.b = param !== 0; return;
			case 'i': flush(); st.i = param !== 0; return;
			case 'ul': case 'uld': case 'uldb': case 'ulw': flush(); st.u = param !== 0; return;
			case 'ulnone': flush(); st.u = false; return;
			case 'strike': case 'striked': flush(); st.s = param !== 0; return;
			case 'plain': flush(); st.b = st.i = st.u = st.s = false; return;
			case 'pard': flush(); top().pendingList = top().pendingList && top().cur.runs.length ? top().pendingList : undefined; top().listLevel = 0; top().style = 0; return;
			case 'ilvl': top().listLevel = Math.max(0, Math.min(8, param ?? 0)); return;
			case 's': if (param !== null && (st.dest === 'text' || st.dest === 'fldrslt')) top().style = param; return;
			case 'fonttbl': case 'colortbl': case 'info': if (first) st.dest = 'skip'; return;
			case 'stylesheet': if (first) st.dest = 'stylesheet'; return;
			case 'field': return;
			case 'fldinst': if (first) { st.dest = 'fldinst'; const parent = stack[stack.length - 1]; st.fieldInst = { text: '' }; if (parent) parent.fieldInst = st.fieldInst; } return;
			case 'fldrslt': if (first) { const fieldGroup = stack[stack.length - 1]; st.dest = 'fldrslt'; const inst = fieldGroup?.fieldInst?.text ?? ''; const l = linkFromInst(inst); if (l) st.link = l; } return;
			case 'listtext': case 'pntext': if (first) { st.dest = 'listtext'; st.capture = { text: '' }; } return;
			case 'pict': if (first) { st.dest = 'pict'; st.pict = { hex: [], ext: null }; } return;
			case 'shppict': return;
			case 'NeXTGraphic': if (first) { st.dest = 'nextgraphic'; st.graphic = { name: '' }; } return;
			case 'footnote': if (first) { st.dest = 'footnote'; builders.push(new Builder()); st.b = st.i = st.u = st.s = false; st.link = undefined; } return;
			case 'annotation': if (first) { st.dest = 'annotation'; st.capture = { text: '' }; } return;
			case 'chftn': case 'chatn': return;
			default:
				if (first && SKIP_DEST.has(word)) st.dest = 'skip';
				return;
		}
	};

	/* Scrivener 3 inline annotation: text between the markers becomes one annotation token. */
	function startAnnotation(s: State): State { flush(); const ns = { ...s, dest: 'annotation' as const, capture: { text: '' }, prevDest: s.dest } as State & { prevDest: State['dest'] }; return ns; }
	function endAnnotation() {
		flush();
		const t = st.capture?.text.trim() ?? '';
		const prev = (st as State & { prevDest?: State['dest'] }).prevDest ?? 'text';
		st = { ...st, dest: prev, capture: undefined };
		if (t) top().add({ text: '', token: { kind: 'annotation', text: t } });
	}
	const inlineFn: Array<{ dest: State['dest'] }> = [];
	function startInlineFootnote() { flush(); inlineFn.push({ dest: st.dest }); builders.push(new Builder()); st = { ...st, dest: 'footnote' }; }
	function endInlineFootnote() {
		flush();
		const saved = inlineFn.pop();
		if (!saved || builders.length < 2) return;
		const b = builders.pop()!;
		const paras = b.finish(headingFor).filter((p) => p.runs.length);
		st = { ...st, dest: saved.dest };
		top().add({ text: '', token: { kind: 'footnote', paras } });
	}

	const n = src.length;
	let k = 0;
	while (k < n) {
		const c = src[k];
		if (c === '{') { openGroup(); k++; continue; }
		if (c === '}') { closeGroup(); k++; continue; }
		if (c === '\\') {
			const nx = src[k + 1];
			if (nx === undefined) break;
			if (/[a-zA-Z]/.test(nx)) {
				let j = k + 1;
				while (j < n && /[a-zA-Z]/.test(src[j])) j++;
				const word = src.slice(k + 1, j);
				let param: number | null = null;
				const m = /^-?\d+/.exec(src.slice(j, j + 12));
				if (m) { param = Number(m[0]); j += m[0].length; }
				if (src[j] === ' ') j++;
				if (word === 'bin' && param) { flush(); k = j + param; continue; }
				if (word !== 'u') flush();
				control(word, param);
				k = j;
				continue;
			}
			if (nx === "'") {
				const h = parseInt(src.slice(k + 2, k + 4), 16);
				k += 4;
				if (skipFallback > 0) { skipFallback--; continue; }
				if (st.dest === 'pict' || st.dest === 'skip') continue;
				if (!Number.isNaN(h)) bytes.push(h);
				continue;
			}
			flush();
			k += 2;
			st.firstInGroup = false;
			if (nx === '*') { st.firstInGroup = true; markStar(); continue; }
			if (nx === '\n' || nx === '\r') { control('par', null); continue; }
			if (nx === '~') { plainChar('\u00A0'); continue; }
			if (nx === '-') continue;
			if (nx === '_') { plainChar('\u2011'); continue; }
			if (nx === '{' || nx === '}' || nx === '\\') { plainChar(nx); continue; }
			continue;
		}
		if (c === '\r' || c === '\n') { k++; continue; }
		flush();
		st.firstInGroup = false;
		plainChar(c);
		k++;
	}
	flush();
	while (stack.length) closeGroup();
	const paras = builders[0].finish(headingFor);
	return { paras, images, unsupportedImages };

	/* "\*" marks an ignorable destination: unknown ones are skipped, known ones handled by control(). */
	function markStar() {
		const m = /^\\([a-zA-Z]+)/.exec(src.slice(k, k + 40));
		const word = m?.[1] ?? '';
		const known = ['fldinst', 'annotation', 'footnote', 'listtext', 'pntext', 'shppict', 'NeXTGraphic', 'pict'];
		if (!known.includes(word)) st.dest = 'skip';
	}
}

/* ---------- Markdown ---------- */

export interface MdOptions {
	/** Pro: inline annotations and linked comments become CriticMarkup comments. Off: left out. */
	keepComments: boolean;
	/** Pro: Scrivener internal links become wikilinks. Off: plain text. */
	keepLinks: boolean;
	/** Resolves a Scrivener item id to a wikilink target (vault path without .md), or null. */
	resolveItem: (id: string) => string | null;
	/** Text of a linked comment by id, and whether Scrivener marked it as a footnote. */
	comment: (id: string) => { text: string; footnote: boolean } | null;
	/** Image placeholder for image index. */
	image: (index: number) => string;
	underline: boolean;
}

export interface MdStats { annotations: number; comments: number; internalLinks: number; footnotes: number; images: number; words: number }

export function emptyStats(): MdStats { return { annotations: 0, comments: 0, internalLinks: 0, footnotes: 0, images: 0, words: 0 }; }

export function escapeMd(t: string): string {
	return t
		.replace(/\\/g, '\\\\')
		.replace(/([*_\x60[\]<$|~])/g, '\\$1')
		.replace(/==/g, '=\\=')
		.replace(/%%/g, '%\\%')
		.replace(/\t/g, ' ');
}

function wrap(text: string, marker: string, close = marker): string {
	const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
	if (!m[2]) return text;
	return m[1] + marker + m[2] + close + m[3];
}

function runsToMd(runs: Run[], o: MdOptions, st: MdStats, footnotes: string[]): string {
	let out = '';
	for (const r of runs) {
		if (r.token) {
			if (r.token.kind === 'image') { st.images++; out += o.image(r.token.index); }
			else if (r.token.kind === 'annotation') {
				st.annotations++;
				if (o.keepComments) out += '{>>' + r.token.text.replace(/\s+/g, ' ').replace(/<</g, '‹‹') + '<<}';
			} else if (r.token.kind === 'footnote') {
				st.footnotes++;
				const body = r.token.paras.map((p) => runsToMd(p.runs, o, st, footnotes)).join(' ').trim();
				footnotes.push(body || ' ');
				out += '[^' + footnotes.length + ']';
			}
			continue;
		}
		if (!r.text) continue;
		let t = escapeMd(r.text);
		if (r.u && o.underline) t = wrap(t, '<u>', '</u>');
		if (r.s) t = wrap(t, '~~');
		if (r.b && r.i) t = wrap(t, '***');
		else if (r.b) t = wrap(t, '**');
		else if (r.i) t = wrap(t, '*');
		if (r.link?.kind === 'url') t = '[' + t + '](' + r.link.target.replace(/[ ()]/g, (c) => encodeURIComponent(c)) + ')';
		else if (r.link?.kind === 'item') {
			st.internalLinks++;
			const target = o.keepLinks ? o.resolveItem(r.link.target) : null;
			if (target) t = '[[' + target + '|' + r.text.replace(/[|\][]/g, ' ').trim() + ']]';
		} else if (r.link?.kind === 'comment') {
			const c = o.comment(r.link.target);
			if (c?.footnote) { st.footnotes++; footnotes.push(c.text || ' '); t = t + '[^' + footnotes.length + ']'; }
			else if (c) { st.comments++; if (o.keepComments) t = '{==' + t + '==}{>>' + c.text.replace(/\s+/g, ' ') + '<<}'; }
		}
		out += t;
	}
	return out;
}

const countWords = (s: string) => (s.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu) ?? []).length + (s.match(/[\u3040-\u30ff\u3400-\u9fff]/g) ?? []).length * 0;

/** Paragraphs → Markdown. Footnote definitions are appended at the end. */
export function toMarkdown(doc: { paras: Para[] }, o: MdOptions, st: MdStats = emptyStats()): { md: string; stats: MdStats } {
	const lines: string[] = [];
	const footnotes: string[] = [];
	let prevList = false;
	let counters: number[] = [];
	for (const p of doc.paras) {
		let text = runsToMd(p.runs, o, st, footnotes);
		const plain = p.runs.map((r) => r.text).join('');
		st.words += countWords(plain);
		text = text.replace(/\n/g, '  \n').replace(/[ \t]+$/g, '');
		if (!text.trim()) { prevList = false; counters = []; continue; }
		if (p.list) {
			const indent = '    '.repeat(p.list.level);
			let marker = '- ';
			if (p.list.ordered) { counters[p.list.level] = (counters[p.list.level] ?? 0) + 1; counters.length = p.list.level + 1; marker = counters[p.list.level] + '. '; }
			const body = text.replace(/^\s+/, '');
			if (!prevList && lines.length) lines.push('');
			lines.push(indent + marker + body);
			prevList = true;
			continue;
		}
		counters = [];
		if (lines.length) lines.push('');
		prevList = false;
		let body = text.replace(/^\s+/, '');
		if (p.heading) body = '#'.repeat(p.heading) + ' ' + body;
		else body = body.replace(/^(#{1,6}\s|>|[-+]\s|\d+[.)]\s)/, '\\$1');
		lines.push(body);
	}
	let md = lines.join('\n');
	if (footnotes.length) md += '\n\n' + footnotes.map((f, i) => '[^' + (i + 1) + ']: ' + f).join('\n');
	return { md: md.trim() + (md.trim() ? '\n' : ''), stats: st };
}

/** Plain text of an RTF document (comments, synopses, notes previews). */
export function rtfToPlain(src: string): string {
	return parseRtf(src).paras.map((p) => p.runs.map((r) => r.text).join('')).join('\n').trim();
}
