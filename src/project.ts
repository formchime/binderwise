/**
 * Scrivener project reader and import planner. Pure: no obsidian import, runs in Node tests.
 * Supports Scrivener 3 projects (Files/Data/<UUID>/content.rtf) and Scrivener 2 projects
 * (Files/Docs/<ID>.rtf), from a .scriv folder or a zip backup of one.
 */
import { XmlParser, attr, child, kids, local, textOf } from './xml';
import { emptyStats, MdStats, parseRtf, rtfToPlain, toMarkdown, RtfImage } from './rtf';
import { openZip } from './zip';

export class ProjectOpenError extends Error {}

/** Files of one project: paths relative to the folder that holds the .scriv package (or zip root). */
export interface ProjectFiles {
	paths: string[];
	read(path: string): Promise<Uint8Array>;
}

export function filesFromZip(bytes: Uint8Array): ProjectFiles {
	let entries: Record<string, Uint8Array>;
	try {
		entries = openZip(bytes, (n) => !n.startsWith('__MACOSX/') && !/(^|\/)\.DS_Store$/.test(n) && !/\/Files\/(search\.indexes|writing\.history|binder\.backup|binder\.autosave)$/.test(n) && !/\/QuickLook\//.test(n));
	} catch (e) {
		throw new ProjectOpenError(e instanceof Error && !/docx/i.test(e.message) ? e.message : 'This file is not a zip of a Scrivener project.');
	}
	return { paths: Object.keys(entries).filter((p) => !p.endsWith('/')), read: async (p) => entries[p] };
}

export type ItemType = 'DraftFolder' | 'ResearchFolder' | 'TrashFolder' | 'Folder' | 'Text' | 'PDF' | 'Image' | 'WebArchive' | 'Media' | 'Other';

export interface BinderItem {
	id: string;
	type: ItemType;
	title: string;
	created?: string;
	modified?: string;
	label?: string;
	status?: string;
	keywords: string[];
	includeInCompile?: boolean;
	custom: Record<string, string>;
	children: BinderItem[];
}

export interface Project {
	name: string;
	version: 2 | 3;
	root: string;
	items: BinderItem[];
	files: ProjectFiles;
	pathSet: Set<string>;
}

const decoder = (b: Uint8Array) => new TextDecoder('utf-8').decode(b).replace(/^\uFEFF/, '');
export const latin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 0x8000))); return s; };

/** Finds the .scrivx, reads labels, status, keywords and the binder tree. */
export async function openProject(files: ProjectFiles, xml: XmlParser): Promise<Project> {
	const scrivx = files.paths.filter((p) => /\.scrivx$/i.test(p) && !/\/Files\//.test(p)).sort((a, b) => a.split('/').length - b.split('/').length)[0];
	if (!scrivx) {
		if (files.paths.some((p) => /binder\.scrivproj$/i.test(p))) throw new ProjectOpenError('This is a Scrivener 1 project. Open it once in Scrivener 3 (it updates the project), then import that copy.');
		throw new ProjectOpenError('No Scrivener project found. Choose a .scriv folder, or a zip backup made with File → Back Up in Scrivener.');
	}
	const root = scrivx.includes('/') ? scrivx.slice(0, scrivx.lastIndexOf('/') + 1) : '';
	let doc: Document;
	try { doc = xml.parse(decoder(await files.read(scrivx))); } catch { throw new ProjectOpenError('The project file (.scrivx) is damaged.'); }
	const top = doc.documentElement;
	if (!top || local(top) !== 'ScrivenerProject') throw new ProjectOpenError('The project file (.scrivx) is not a Scrivener project.');
	const version: 2 | 3 = (attr(top, 'Version') ?? '2.0').startsWith('1') ? 2 : 3;
	/** Project-level lists (labels, status, keywords, custom fields) sit directly under the project root, never inside the binder. */
	const map = (parentName: string, itemName: string) => {
		const m = new Map<string, string>();
		const parent = kids(top).find((k) => local(k) === parentName) ?? null;
		if (!parent) return m;
		for (const el of findAll(parent, itemName)) {
			const id = attr(el, 'ID');
			const title = child(el, 'Title');
			const name = (title ? textOf(title) : textOf(el)).trim();
			if (id !== null && name) m.set(id, name);
		}
		return m;
	};
	const labels = map('LabelSettings', 'Label');
	const statuses = map('StatusSettings', 'Status');
	const keywords = map('Keywords', 'Keyword');
	const customFields = map('CustomMetaDataSettings', 'MetaDataField');
	const binder = child(top, 'Binder');
	if (!binder) throw new ProjectOpenError('The project file has no binder.');
	const readItem = (el: Element): BinderItem => {
		const meta = child(el, 'MetaData');
		const id = attr(el, 'UUID') ?? attr(el, 'ID') ?? '';
		const t = (attr(el, 'Type') ?? 'Text') as ItemType;
		const kw = child(el, 'Keywords');
		const custom: Record<string, string> = {};
		const cm = meta ? child(meta, 'CustomMetaData') : null;
		if (cm) for (const it of kids(cm)) {
			const f = child(it, 'FieldID'), v = child(it, 'Value');
			if (f && v) custom[customFields.get(textOf(f).trim()) ?? textOf(f).trim()] = rtfOrText(textOf(v));
		}
		const labelId = meta && child(meta, 'LabelID') ? textOf(child(meta, 'LabelID')!).trim() : null;
		const statusId = meta && child(meta, 'StatusID') ? textOf(child(meta, 'StatusID')!).trim() : null;
		const inc = meta && child(meta, 'IncludeInCompile') ? textOf(child(meta, 'IncludeInCompile')!).trim() : null;
		const ch = child(el, 'Children');
		const titleEl = child(el, 'Title');
		return {
			id, type: ['DraftFolder', 'ResearchFolder', 'TrashFolder', 'Folder', 'Text', 'PDF', 'Image', 'WebArchive', 'Media'].includes(t) ? t : 'Other',
			title: titleEl ? textOf(titleEl).trim() : '',
			created: attr(el, 'Created') ?? undefined,
			modified: attr(el, 'Modified') ?? undefined,
			label: labelId !== null && labelId !== '-1' && labelId !== '0' ? labels.get(labelId) : undefined,
			status: statusId !== null && statusId !== '-1' && statusId !== '0' ? statuses.get(statusId) : undefined,
			keywords: kw ? kids(kw).map((k) => keywords.get(textOf(k).trim()) ?? '').filter(Boolean) : [],
			includeInCompile: inc === null ? undefined : inc === 'Yes',
			custom,
			children: ch ? kids(ch).filter((c) => local(c) === 'BinderItem').map(readItem) : [],
		};
	};
	const items = kids(binder).filter((c) => local(c) === 'BinderItem').map(readItem);
	const name = scrivx.slice(scrivx.lastIndexOf('/') + 1).replace(/\.scrivx$/i, '');
	return { name, version, root, items, files, pathSet: new Set(files.paths) };
}

function rtfOrText(v: string): string { return v.trim().startsWith('{\\rtf') ? rtfToPlain(v) : v.trim(); }
function findAll(el: Element, name: string): Element[] {
	const out: Element[] = [];
	for (const k of kids(el)) { if (local(k) === name) out.push(k); out.push(...findAll(k, name)); }
	return out;
}

/** Where an item's parts live inside the package. */
export function partPath(p: Project, item: BinderItem, part: 'content' | 'notes' | 'synopsis' | 'comments'): string | null {
	const cands: string[] = [];
	if (p.version === 3) {
		const base = p.root + 'Files/Data/' + item.id + '/';
		if (part === 'content') cands.push(base + 'content.rtf');
		if (part === 'notes') cands.push(base + 'notes.rtf');
		if (part === 'synopsis') cands.push(base + 'synopsis.txt');
		if (part === 'comments') cands.push(base + 'content.comments');
	} else {
		const base = p.root + 'Files/Docs/' + item.id;
		if (part === 'content') cands.push(base + '.rtf');
		if (part === 'notes') cands.push(base + '_notes.rtf');
		if (part === 'synopsis') cands.push(base + '_synopsis.txt');
		if (part === 'comments') cands.push(base + '.comments');
	}
	return cands.find((c) => p.pathSet.has(c)) ?? null;
}

/** The binary file of a PDF / image / media item, if any. */
export function mediaPath(p: Project, item: BinderItem): string | null {
	if (p.version === 3) {
		const pre = p.root + 'Files/Data/' + item.id + '/content.';
		return p.files.paths.find((x) => x.startsWith(pre) && !x.endsWith('.rtf') && !x.endsWith('.comments') && !x.endsWith('.styles')) ?? null;
	}
	const pre = p.root + 'Files/Docs/' + item.id + '.';
	return p.files.paths.find((x) => x.startsWith(pre) && !/\.(rtf|comments)$/.test(x) && !x.includes('_')) ?? null;
}

export function snapshotPaths(p: Project, item: BinderItem): string[] {
	const pre = p.root + 'Snapshots/' + item.id + '.snapshots/';
	return p.files.paths.filter((x) => x.startsWith(pre) && x.endsWith('.rtf')).sort();
}

/* ---------- Plan ---------- */

export interface ImportOptions {
	/** Target folder in the vault ('' = vault root). The project gets its own folder inside it. */
	folder: string;
	numberPrefix: boolean;
	includeResearch: boolean;
	includeTrash: boolean;
	underline: boolean;
	/** Previous / manuscript / next links on Draft notes, in binder order. */
	sceneNav: boolean;
	/** word_count property on each imported note. */
	wordCount: boolean;
	/** Pro features, already AND-ed with the license. */
	pro: { metadata: boolean; comments: boolean; links: boolean; snapshots: boolean; docNotes: boolean };
}

export interface PlannedFolder { kind: 'folder'; path: string }
export interface PlannedNote { kind: 'note'; path: string; content: string; images: Array<{ placeholder: string; name: string; data: Uint8Array }> }
export interface PlannedFile { kind: 'file'; path: string; data: Uint8Array }
export type Planned = PlannedFolder | PlannedNote | PlannedFile;

export interface Found { synopses: number; docNotes: number; comments: number; annotations: number; internalLinks: number; metadata: number; snapshots: number }
export interface SectionCount { folders: number; documents: number; files: number; words: number }
export interface BinderLine { depth: number; title: string; kind: 'folder' | 'document' | 'file' | 'skipped'; words?: number }
export interface ProSynopsisSample { title: string; text: string }
export interface ProMetaSample { title: string; label?: string; status?: string; keywords: string[] }
export interface ProNoteSample { title: string; excerpt: string }
export interface ProSnapshotSample { title: string; count: number }
export interface ProPreview {
	synopses: ProSynopsisSample[];
	metadata: ProMetaSample[];
	docNotes: ProNoteSample[];
	snapshots: ProSnapshotSample[];
}
export interface Plan {
	rootPath: string;
	projectName: string;
	version: 2 | 3;
	entries: Planned[];
	documents: number; folders: number; files: number; words: number; images: number; footnotes: number;
	sections: { draft: SectionCount; research: SectionCount; other: SectionCount; trash: SectionCount };
	binder: BinderLine[];
	found: Found;
	proPreview: ProPreview;
	warnings: string[];
	skipped: string[];
	preview: string;
	mocPath: string | null;
}

export function safeName(s: string, fallback = 'Untitled'): string {
	const t = s.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\p{Cc}/gu, '').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 120).trim();
	return t || fallback;
}


/** Builds every folder, note and file the import will create, without touching the vault. */
export async function planImport(p: Project, o: ImportOptions, exists: (path: string) => boolean): Promise<Plan> {
	const join = (a: string, b: string) => (a ? a + '/' + b : b);
	let rootPath = join(o.folder.replace(/^\/+|\/+$/g, ''), safeName(p.name, 'Scrivener project'));
	if (exists(rootPath)) { let i = 2; while (exists(rootPath + ' ' + i)) i++; rootPath = rootPath + ' ' + i; }
	const entries: Planned[] = [];
	const emptySection = (): SectionCount => ({ folders: 0, documents: 0, files: 0, words: 0 });
	const plan: Plan = { rootPath, projectName: p.name, version: p.version, entries, documents: 0, folders: 0, files: 0, words: 0, images: 0, footnotes: 0,
		sections: { draft: emptySection(), research: emptySection(), other: emptySection(), trash: emptySection() },
		binder: [], found: { synopses: 0, docNotes: 0, comments: 0, annotations: 0, internalLinks: 0, metadata: 0, snapshots: 0 },
		proPreview: { synopses: [], metadata: [], docNotes: [], snapshots: [] },
		warnings: [], skipped: [], preview: '', mocPath: null };
	entries.push({ kind: 'folder', path: rootPath });
	const wordsById = new Map<string, number>();
	const SAMPLE = 6;
	const clip = (s: string, n = 180) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
	const pushSynopsis = (title: string, text: string) => { if (text && plan.proPreview.synopses.length < SAMPLE) plan.proPreview.synopses.push({ title, text: clip(text) }); };
	const pushMeta = (it: BinderItem) => {
		if (!(it.label || it.status || it.keywords.length) || plan.proPreview.metadata.length >= SAMPLE) return;
		plan.proPreview.metadata.push({ title: it.title || 'Untitled', label: it.label, status: it.status, keywords: it.keywords.slice(0, 6) });
	};
	const pushDocNote = (title: string, text: string) => { if (text && plan.proPreview.docNotes.length < SAMPLE) plan.proPreview.docNotes.push({ title, excerpt: clip(text) }); };
	const pushSnaps = (title: string, count: number) => { if (count && plan.proPreview.snapshots.length < SAMPLE) plan.proPreview.snapshots.push({ title, count }); };

	// Pass 1: paths for every item, so internal links can point at notes created later.
	interface Slot { item: BinderItem; dir: string; notePath: string | null; filePath: string | null; folderPath: string | null }
	const slots: Slot[] = [];
	const byId = new Map<string, Slot>();
	const used = new Set<string>();
	const unique = (path: string) => { let c = path; let i = 2; const dot = path.lastIndexOf('.'); while (used.has(c.toLowerCase())) { c = dot > path.lastIndexOf('/') ? path.slice(0, dot) + ' ' + i + path.slice(dot) : path + ' ' + i; i++; } used.add(c.toLowerCase()); return c; };
	const hasText = (it: BinderItem) => !!partPath(p, it, 'content');
	/** A note is created when there is text, or (Pro) a synopsis or document notes to keep. */
	const wantsNote = (it: BinderItem) => hasText(it) || (o.pro.metadata && !!partPath(p, it, 'synopsis')) || (o.pro.docNotes && !!partPath(p, it, 'notes'));
	const place = (list: BinderItem[], dir: string, topLevel: boolean) => {
		const visible = list.filter((it) => {
			if (it.type === 'TrashFolder' && !o.includeTrash) { if (countAll(it) > 0) plan.skipped.push('Trash (' + countAll(it) + ' items)'); return false; }
			if (it.type === 'ResearchFolder' && !o.includeResearch) { plan.skipped.push((it.title || 'Research') + ' (research folder)'); return false; }
			return true;
		});
		const width = Math.max(2, String(visible.length).length);
		visible.forEach((it, idx) => {
			const base = safeName(it.title || (it.type === 'DraftFolder' ? 'Draft' : it.type === 'ResearchFolder' ? 'Research' : 'Untitled'));
			const name = o.numberPrefix && !topLevel ? String(idx + 1).padStart(width, '0') + ' ' + base : base;
			const slot: Slot = { item: it, dir, notePath: null, filePath: null, folderPath: null };
			const media = it.type === 'Text' || it.type === 'Folder' || it.type.endsWith('Folder') ? null : mediaPath(p, it);
			if (it.children.length) {
				slot.folderPath = unique(join(dir, name));
				if (wantsNote(it)) slot.notePath = unique(join(slot.folderPath, name + '.md'));
			} else if (media) {
				slot.filePath = unique(join(dir, name + media.slice(media.lastIndexOf('.')).toLowerCase()));
			} else if (it.type.endsWith('Folder') && !hasText(it)) {
				slot.folderPath = unique(join(dir, name));
				if (wantsNote(it)) slot.notePath = unique(join(slot.folderPath, name + '.md'));
			} else if (!wantsNote(it) && it.type !== 'Text') {
				slot.folderPath = null;
			} else {
				slot.notePath = unique(join(dir, name + '.md'));
			}
			slots.push(slot);
			byId.set(it.id, slot);
			if (it.children.length) place(it.children, slot.folderPath!, false);
		});
	};
	place(p.items, rootPath, true);

	const resolveItem = (id: string) => {
		const s = byId.get(id);
		const target = s?.notePath ?? s?.filePath;
		return target ? target.replace(/\.md$/, '') : null;
	};

	// Pass 2: content.
	const previewParts: string[] = [];
	for (const s of slots) {
		const it = s.item;
		if (s.folderPath) { entries.push({ kind: 'folder', path: s.folderPath }); plan.folders++; }
		if (s.filePath) {
			const mp = mediaPath(p, it)!;
			entries.push({ kind: 'file', path: s.filePath, data: await p.files.read(mp) });
			plan.files++;
			continue;
		}
		if (!s.notePath) {
			// Still count what Pro would keep, so the preview can say so.
			const synSkip = partPath(p, it, 'synopsis');
			if (synSkip) {
				const synText = decoder(await p.files.read(synSkip)).trim();
				if (synText) { plan.found.synopses++; pushSynopsis(it.title || 'Untitled', synText); }
			}
			const notesSkip = partPath(p, it, 'notes');
			if (notesSkip) {
				const notesText = toMarkdown(parseRtf(latin1(await p.files.read(notesSkip))), {
					keepComments: false, keepLinks: false, resolveItem, underline: o.underline, comment: () => null, image: () => '',
				}).md.trim();
				if (notesText) { plan.found.docNotes++; pushDocNote(it.title || 'Untitled', notesText); }
			}
			if (it.label || it.status || it.keywords.length || Object.keys(it.custom).length) { plan.found.metadata++; pushMeta(it); }
			const snapsSkip = snapshotPaths(p, it).length;
			plan.found.snapshots += snapsSkip;
			pushSnaps(it.title || 'Untitled', snapsSkip);
			continue;
		}
		const stats: MdStats = emptyStats();
		const cPath = partPath(p, it, 'content');
		const comments = await readComments(p, it);
		const images: PlannedNote['images'] = [];
		let body = '';
		if (cPath) {
			const doc = parseRtf(latin1(await p.files.read(cPath)));
			const imgName = (img: RtfImage) => safeName(it.title || 'image', 'image') + '-' + (img.index + 1) + '.' + img.ext;
			for (const img of doc.images) {
				let data = img.data;
				if (!data && img.fileName) {
					const dir = cPath.slice(0, cPath.lastIndexOf('/') + 1);
					const cand = [dir + img.fileName, dir + 'content.rtfd/' + img.fileName].find((x) => p.pathSet.has(x));
					if (cand) data = await p.files.read(cand);
				}
				if (data) images.push({ placeholder: '\uFDD0' + img.index + '\uFDD1', name: imgName(img), data });
			}
			const ok = new Set(images.map((x) => x.placeholder));
			if (doc.unsupportedImages) plan.warnings.push((it.title || 'Untitled') + ': ' + doc.unsupportedImages + ' picture(s) in a format Obsidian can\'t show were left out.');
			body = toMarkdown(doc, {
				keepComments: o.pro.comments, keepLinks: o.pro.links, resolveItem, underline: o.underline,
				comment: (id) => comments.get(id) ?? null,
				image: (i) => (ok.has('\uFDD0' + i + '\uFDD1') ? '\uFDD0' + i + '\uFDD1' : ''),
			}, stats).md;
		}
		const synPath = partPath(p, it, 'synopsis');
		const synopsis = synPath ? decoder(await p.files.read(synPath)).trim() : '';
		const notesPath = partPath(p, it, 'notes');
		const notes = notesPath ? toMarkdown(parseRtf(latin1(await p.files.read(notesPath))), {
			keepComments: false, keepLinks: o.pro.links, resolveItem, underline: o.underline, comment: () => null, image: () => '',
		}).md.trim() : '';
		const hasMeta = !!(it.label || it.status || it.keywords.length || Object.keys(it.custom).length);
		if (synopsis) { plan.found.synopses++; pushSynopsis(it.title || 'Untitled', synopsis); }
		if (notes) { plan.found.docNotes++; pushDocNote(it.title || 'Untitled', notes); }
		if (hasMeta) { plan.found.metadata++; pushMeta(it); }
		plan.found.comments += stats.comments;
		plan.found.annotations += stats.annotations;
		plan.found.internalLinks += stats.internalLinks;
		plan.footnotes += stats.footnotes;
		plan.images += images.length;
		plan.words += stats.words;
		wordsById.set(it.id, stats.words);
		plan.sections[sectionOf(p, it)].words += stats.words;

		const props: string[] = [];
		if (o.wordCount) props.push('word_count: ' + stats.words);
		if (o.pro.metadata) {
			if (synopsis) props.push('synopsis: ' + yamlStr(synopsis));
			if (it.label) props.push('label: ' + yamlStr(it.label));
			if (it.status) props.push('status: ' + yamlStr(it.status));
			if (it.keywords.length) props.push('keywords:\n' + it.keywords.map((k) => '  - ' + yamlStr(k)).join('\n'));
			for (const [k, v] of Object.entries(it.custom)) if (v) props.push(yamlKey(k) + ': ' + yamlStr(v));
			if (it.includeInCompile !== undefined && isDraft(p, it)) props.push('include_in_compile: ' + it.includeInCompile);
			if (it.created) props.push('created: ' + yamlStr(isoDate(it.created)));
			if (it.modified) props.push('modified: ' + yamlStr(isoDate(it.modified)));
		}
		let content = props.length ? '---\n' + props.join('\n') + '\n---\n\n' : '';
		content += body;
		if (notes && o.pro.docNotes) content += (content.trim() ? '\n' : '') + '> [!note] Document notes\n' + notes.split('\n').map((l) => '> ' + l).join('\n') + '\n';
		if (!content.trim()) content = '';
		entries.push({ kind: 'note', path: s.notePath, content, images });
		plan.documents++;
		if (previewParts.length < 3 && body.trim()) previewParts.push('### ' + (it.title || 'Untitled') + '\n' + body.slice(0, 1200));

		const snaps = snapshotPaths(p, it);
		plan.found.snapshots += snaps.length;
		pushSnaps(it.title || 'Untitled', snaps.length);
		if (snaps.length && o.pro.snapshots) {
			const dir = unique(join(rootPath, 'Snapshots/' + safeName(it.title || 'Untitled')));
			entries.push({ kind: 'folder', path: rootPath + '/Snapshots' }, { kind: 'folder', path: dir });
			const titles = await snapshotTitles(p, it);
			for (const sp of snaps) {
				const file = sp.slice(sp.lastIndexOf('/') + 1);
				const label = titles.get(file) ?? file.replace(/\.rtf$/, '');
				const md = toMarkdown(parseRtf(latin1(await p.files.read(sp))), { keepComments: false, keepLinks: false, resolveItem, underline: o.underline, comment: () => null, image: () => '' }).md;
				entries.push({ kind: 'note', path: unique(join(dir, safeName(label, 'Snapshot') + '.md')), content: md, images: [] });
			}
		}
	}

	// Manuscript order index (free): the Draft folder's documents as links, in binder order.
	const draft = p.items.find((i) => i.type === 'DraftFolder');
	const draftNotes: Array<{ path: string; title: string }> = [];
	if (draft) {
		const lines: string[] = [];
		let scenes = 0, draftWords = 0;
		const walk = (list: BinderItem[], depth: number) => {
			for (const it of list) {
				const target = resolveItem(it.id);
				const title = (it.title || 'Untitled').replace(/[|\][]/g, ' ');
				const words = wordsById.get(it.id);
				const wordBit = words !== undefined ? ' · ' + words.toLocaleString('en-US') + (words === 1 ? ' word' : ' words') : '';
				lines.push('    '.repeat(depth) + '- ' + (target ? '[[' + target + '|' + title + ']]' : title) + wordBit);
				if (target && byId.get(it.id)?.notePath) {
					draftNotes.push({ path: byId.get(it.id)!.notePath!, title: it.title || 'Untitled' });
					scenes++;
					draftWords += words ?? 0;
				}
				walk(it.children, depth + 1);
			}
		};
		walk(draft.children, 0);
		if (lines.length) {
			const mocPath = unique(join(rootPath, safeName(p.name) + ' - manuscript order.md'));
			plan.mocPath = mocPath;
			const summary = scenes + (scenes === 1 ? ' scene' : ' scenes') + ' · ' + draftWords.toLocaleString('en-US') + ' words';
			entries.push({ kind: 'note', path: mocPath,
				content: 'Manuscript order from the Scrivener binder (' + (draft.title || 'Draft') + ').\n\n' + summary + '\n\n' + lines.join('\n') + '\n', images: [] });
		}
	}

	if (o.sceneNav && draftNotes.length) {
		const mocLink = plan.mocPath ? '[[' + plan.mocPath.replace(/\.md$/, '') + '|Manuscript order]]' : '';
		const noteByPath = new Map(entries.filter((e): e is PlannedNote => e.kind === 'note').map((e) => [e.path, e]));
		draftNotes.forEach((cur, i) => {
			const note = noteByPath.get(cur.path);
			if (!note) return;
			const prev = draftNotes[i - 1], next = draftNotes[i + 1];
			const bits: string[] = [];
			if (prev) bits.push('← [[' + prev.path.replace(/\.md$/, '') + '|' + prev.title.replace(/[|\][]/g, ' ') + ']]');
			if (mocLink) bits.push(mocLink);
			if (next) bits.push('[[' + next.path.replace(/\.md$/, '') + '|' + next.title.replace(/[|\][]/g, ' ') + ']] →');
			if (!bits.length) return;
			note.content = (note.content.trim() ? note.content.replace(/\s+$/, '') + '\n\n' : '') + bits.join(' · ') + '\n';
		});
	}

	for (const s of slots) {
		const sec = plan.sections[sectionOf(p, s.item)];
		if (s.folderPath) sec.folders++;
		if (s.notePath) sec.documents++;
		if (s.filePath) sec.files++;
	}
	plan.binder = binderLines(p, o, wordsById);
	plan.preview = previewParts.join('\n\n');
	return plan;
}

function isDraft(p: Project, it: BinderItem): boolean {
	const draft = p.items.find((i) => i.type === 'DraftFolder');
	const has = (l: BinderItem[]): boolean => l.some((x) => x === it || has(x.children));
	return !!draft && has(draft.children);
}
const countAll = (it: BinderItem): number => it.children.reduce((a, c) => a + 1 + countAll(c), 0);

function sectionOf(p: Project, it: BinderItem): keyof Plan['sections'] {
	const has = (l: BinderItem[]): boolean => l.some((x) => x === it || has(x.children));
	for (const root of p.items) {
		if (root !== it && !has(root.children)) continue;
		if (root.type === 'DraftFolder') return 'draft';
		if (root.type === 'ResearchFolder') return 'research';
		if (root.type === 'TrashFolder') return 'trash';
		return 'other';
	}
	return 'other';
}

const BINDER_CAP = 200;
function binderLines(p: Project, o: ImportOptions, wordsById: Map<string, number>): BinderLine[] {
	const out: BinderLine[] = [];
	const walk = (list: BinderItem[], depth: number) => {
		for (const it of list) {
			if (out.length >= BINDER_CAP) return;
			const title = it.title || (it.type === 'DraftFolder' ? 'Draft' : it.type === 'ResearchFolder' ? 'Research' : it.type === 'TrashFolder' ? 'Trash' : 'Untitled');
			if (it.type === 'TrashFolder' && !o.includeTrash) { out.push({ depth, title: title + ' (not imported)', kind: 'skipped' }); continue; }
			if (it.type === 'ResearchFolder' && !o.includeResearch) { out.push({ depth, title: title + ' (not imported)', kind: 'skipped' }); continue; }
			const folder = it.children.length > 0 || it.type.endsWith('Folder');
			const file = !folder && it.type !== 'Text' && it.type !== 'Folder';
			const words = wordsById.get(it.id);
			out.push({ depth, title, kind: folder ? 'folder' : file ? 'file' : 'document', words });
			if (it.children.length) walk(it.children, depth + 1);
		}
	};
	walk(p.items, 0);
	return out;
}

/** Scrivener 3 linked comments / footnotes: content.comments XML with RTF bodies. Format 待查證 against more real projects. */
async function readComments(p: Project, it: BinderItem): Promise<Map<string, { text: string; footnote: boolean }>> {
	const m = new Map<string, { text: string; footnote: boolean }>();
	const path = partPath(p, it, 'comments');
	if (!path) return m;
	const s = decoder(await p.files.read(path));
	const re = /<Comment\b([^>]*)>([\s\S]*?)<\/Comment>/g;
	let x: RegExpExecArray | null;
	while ((x = re.exec(s))) {
		const id = /\bID="([^"]+)"/.exec(x[1])?.[1];
		if (!id) continue;
		const fn = /\bFootnote="Yes"/i.test(x[1]);
		let body = x[2].replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '');
		body = body.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
		const text = body.trim().startsWith('{\\rtf') ? rtfToPlain(body) : body.trim();
		m.set(id, { text: text.replace(/\s+/g, ' ').trim(), footnote: fn });
	}
	return m;
}

async function snapshotTitles(p: Project, it: BinderItem): Promise<Map<string, string>> {
	const m = new Map<string, string>();
	const idx = p.root + 'Snapshots/' + it.id + '.snapshots/index.xml';
	if (!p.pathSet.has(idx)) return m;
	const s = decoder(await p.files.read(idx));
	const re = /<Snapshot\b([^>]*)>([\s\S]*?)<\/Snapshot>/g;
	let x: RegExpExecArray | null;
	while ((x = re.exec(s))) {
		const date = /\bDate="([^"]+)"/.exec(x[1])?.[1] ?? '';
		const title = /<Title>([\s\S]*?)<\/Title>/.exec(x[2])?.[1]?.trim() ?? '';
		const file = /<File>([\s\S]*?)<\/File>/.exec(x[2])?.[1]?.trim();
		const label = [date.slice(0, 16).replace(/:/g, '-'), title].filter(Boolean).join(' ');
		if (file) m.set(file, label);
	}
	return m;
}

function yamlStr(s: string): string { return JSON.stringify(s.replace(/\r/g, '')); }
function yamlKey(k: string): string { const c = k.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); return c || 'field'; }
/** "2025-03-15 11:06:57 -0400" → "2025-03-15T11:06:57-04:00" */
export function isoDate(s: string): string {
	const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-])(\d{2})(\d{2})$/.exec(s.trim());
	return m ? m[1] + 'T' + m[2] + m[3] + m[4] + ':' + m[5] : s.trim();
}

function sectionBit(label: string, s: SectionCount): string {
	const n = (c: number, w: string) => c + ' ' + w + (c === 1 ? '' : 's');
	const bits = [s.documents ? n(s.documents, 'document') : '', s.folders ? n(s.folders, 'folder') : '', s.files ? n(s.files, 'file') : '',
		s.words ? s.words.toLocaleString('en-US') + ' words' : ''].filter(Boolean);
	return bits.length ? label + ': ' + bits.join(', ') : '';
}

/** Preview copy: project heading, Draft vs Research counts, what Pro would add, and binder lines. */
export function summarize(plan: Plan, pro: ImportOptions['pro']): { heading: string; line: string; detail: string; proLines: string[]; notes: string[]; binder: string[] } {
	const n = (c: number, w: string) => c + ' ' + w + (c === 1 ? '' : 's');
	const heading = plan.projectName + ' · Scrivener ' + plan.version;
	const line = [n(plan.documents, 'note'), plan.folders ? n(plan.folders, 'folder') : '', plan.files ? n(plan.files, 'file') : '', plan.images ? n(plan.images, 'image') : '',
		plan.footnotes ? n(plan.footnotes, 'footnote') : '', plan.words.toLocaleString('en-US') + ' words'].filter(Boolean).join(' · ');
	const detail = [sectionBit('Draft', plan.sections.draft), sectionBit('Research', plan.sections.research), sectionBit('Other folders', plan.sections.other),
		sectionBit('Trash', plan.sections.trash)].filter(Boolean).join(' · ');
	const f = plan.found;
	const proLines: string[] = [];
	if (f.synopses && !pro.metadata) proLines.push(n(f.synopses, 'synopsis').replace('synopsiss', 'synopses'));
	if (f.metadata && !pro.metadata) proLines.push('labels, status or keywords on ' + n(f.metadata, 'document'));
	if (f.docNotes && !pro.docNotes) proLines.push(n(f.docNotes, 'document note'));
	if ((f.comments + f.annotations) && !pro.comments) proLines.push(n(f.comments + f.annotations, 'comment'));
	if (f.internalLinks && !pro.links) proLines.push(n(f.internalLinks, 'internal link'));
	if (f.snapshots && !pro.snapshots) proLines.push(n(f.snapshots, 'snapshot'));
	const notes = [...plan.warnings];
	if (plan.skipped.length) notes.push('Not imported: ' + plan.skipped.join(', ') + '.');
	const binder = plan.binder.map((b) => '  '.repeat(b.depth) + b.title + (b.words ? ' · ' + b.words.toLocaleString('en-US') + (b.words === 1 ? ' word' : ' words') : ''));
	return { heading, line, detail, proLines, notes, binder };
}

/** Sample of Pro-only content for the free preview. Empty when Pro is already keeping those items. */
export function proPreviewLines(plan: Plan, pro: ImportOptions['pro']): string[] {
	const lines: string[] = [];
	const p = plan.proPreview;
	if (!pro.metadata) {
		for (const s of p.synopses) lines.push('Synopsis · ' + s.title + ': ' + s.text);
		for (const m of p.metadata) {
			const bits = [m.label ? 'label ' + m.label : '', m.status ? 'status ' + m.status : '', m.keywords.length ? 'keywords ' + m.keywords.join(', ') : ''].filter(Boolean);
			if (bits.length) lines.push('Metadata · ' + m.title + ': ' + bits.join('; '));
		}
	}
	if (!pro.docNotes) for (const n of p.docNotes) lines.push('Document notes · ' + n.title + ': ' + n.excerpt);
	if (!pro.snapshots) for (const s of p.snapshots) lines.push('Snapshots · ' + s.title + ': ' + s.count);
	return lines;
}
