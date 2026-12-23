import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { DOMParser } from '@xmldom/xmldom';
import { parseRtf, toMarkdown, escapeMd, MdOptions } from '../src/rtf';
import { filesFromZip, openProject, planImport, summarize, proPreviewLines, ImportOptions, ProjectFiles, ProjectOpenError, Plan, PlannedNote, isoDate, safeName } from '../src/project';
import { LicenseManager, DEFAULT_LICENSE_CONFIG } from '../src/license/licenseManager';
import { EMPTY_LICENSE, HttpPost } from '../src/license/types';
import { checkRegion, CHECKOUT_READY, CHECKOUT_URL } from '../src/license/checkout';
import {
	CROSS_PLUGIN_AFTER, CROSS_PLUGIN_AFTER2, CROSS_PLUGIN_BEFORE, CROSS_PLUGIN_IMPORTWISE, CROSS_PLUGIN_MID, CROSS_PLUGIN_MID2, CROSS_PLUGIN_PASSAGEWISE, CROSS_PLUGIN_SHEETWISE,
	DONT_SHOW_AGAIN_LABEL, PREVIEW_FINISH_FIRST, SEE_PRO_LABEL, crossPluginVisible, importOfferText, renderCrossPluginLine, renderImportOffer,
} from '../src/importOffer';

let passed = 0;
const failures: string[] = [];
const jobs: Promise<void>[] = [];
function test(name: string, fn: () => void | Promise<void>) {
	jobs.push((async () => { try { await fn(); passed++; } catch (e) { failures.push(name + ': ' + (e instanceof Error ? e.message : String(e))); } })());
}
function assert(c: unknown, m: string): asserts c { if (!c) throw new Error(m); }
function eq<T>(a: T, b: T, m = '') { if (a !== b) throw new Error(m + ' expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a)); }
function has(s: string, sub: string, m = '') { if (!s.includes(sub)) throw new Error((m ? m + ': ' : '') + 'missing ' + JSON.stringify(sub) + ' in\n' + s.slice(0, 1500)); }
function lacks(s: string, sub: string, m = '') { if (s.includes(sub)) throw new Error((m ? m + ': ' : '') + 'unexpected ' + JSON.stringify(sub) + ' in\n' + s.slice(0, 1500)); }

const xml = { parse: (s: string) => new DOMParser().parseFromString(s, 'application/xml') as unknown as Document };
const md = (rtf: string, o: Partial<MdOptions> = {}) => toMarkdown(parseRtf(rtf), { keepComments: true, keepLinks: true, resolveItem: (id) => 'Notes/' + id, comment: () => null, image: (i) => '<IMG' + i + '>', underline: true, ...o }).md;
const FREE: ImportOptions['pro'] = { metadata: false, comments: false, links: false, snapshots: false, docNotes: false };
const PRO: ImportOptions['pro'] = { metadata: true, comments: true, links: true, snapshots: true, docNotes: true };
const opts = (pro: ImportOptions['pro'], extra: Partial<ImportOptions> = {}): ImportOptions => ({ folder: 'Imports', numberPrefix: true, includeResearch: true, includeTrash: false, underline: true, sceneNav: false, wordCount: false, pro, ...extra });
const note = (plan: Plan, end: string) => { const n = plan.entries.find((e): e is PlannedNote => e.kind === 'note' && e.path.endsWith(end)); assert(n, 'no note ending ' + end + ' in ' + plan.entries.map((e) => e.path).join(', ')); return n; };

/* ---------- RTF ---------- */

test('RTF: bold, italic, underline, strike, Cocoa paragraphs', () => {
	const out = md('{\\rtf1\\ansi\\ansicpg1252\\cocoartf2821 {\\fonttbl\\f0\\fswiss Helvetica;}{\\colortbl;\\red255\\green255\\blue255;}\n\\pard\\f0\\fs24 Plain {\\b bold} {\\i italic} {\\ul under} {\\strike gone} \\b both\\i  bi\\b0\\i0 .\\\nSecond line}');
	has(out, 'Plain **bold** *italic* <u>under</u> ~~gone~~ **both** ***bi***.');
	has(out, '\n\nSecond line');
	lacks(out, 'Helvetica');
});

test('RTF: code page 1252, \\u with fallback, Big5 code page', () => {
	eq(md("{\\rtf1\\ansi\\ansicpg1252 couldn\\'92t \\u8212? dash \\uc2\\u20013 xx ok}").trim(), 'couldn’t — dash 中 ok');
	eq(md("{\\rtf1\\ansi\\ansicpg950 \\'a4\\'a4\\'a4\\'e5}").trim(), '中文');
});

test('RTF: bullet and numbered lists with levels', () => {
	const out = md('{\\rtf1\\ansi\n\\pard\\ls1\\ilvl0{\\listtext\t\\uc0\\u8226 \t}One\\\n{\\listtext\t\\uc0\\u8226 \t}Two\\\n\\pard\\ls1\\ilvl1{\\listtext\t1.\t}Sub\\\n\\pard After}');
	has(out, '- One\n- Two\n    1. Sub');
	has(out, '\n\nAfter');
});

test('RTF: stylesheet headings, hyperlinks, footnotes, pictures', () => {
	const rtf = '{\\rtf1\\ansi{\\stylesheet{\\s0 Normal;}{\\s1 heading 1;}{\\s2 Heading 2;}}\\pard\\s1 Big title\\par\\pard\\s2 Smaller\\par\\pard\\s0 See {\\field{\\*\\fldinst{HYPERLINK "https://example.org/a b"}}{\\fldrslt the site}} now{\\super\\chftn}{\\footnote\\pard\\plain {\\super\\chftn} A {\\i note}.} end{\\pict\\pngblip\\picw1\\pich1 89504e47}\\par}';
	const out = md(rtf);
	has(out, '# Big title');
	has(out, '## Smaller');
	has(out, 'See [the site](https://example.org/a%20b) now[^1] end<IMG0>');
	has(out, '[^1]: A *note*.');
	const d = parseRtf(rtf);
	eq(d.images.length, 1); eq(d.images[0].ext, 'png'); eq(d.images[0].data!.length, 4); eq(d.images[0].data![1], 0x50);
});

test('RTF: Scrivener 3 inline annotation and inline footnote (escaped markup)', () => {
	const rtf = "{\\rtf1\\ansi\\ansicpg1252 chicken\n\\f1\\fs24 \\{\\\\Scrv_annot \\\\color=\\{\\\\R=1.000000\\\\G=0.000000\\\\B=0.000000\\} \\\\text=\n\\f0\\fs26  keep the skin if you like\n\\f1\\fs24 \\\\end_Scrv_annot\\}\n\\f0\\fs26  tonight\\{\\\\Scrv_fn=Serves {\\i two}.\\\\end_Scrv_fn\\} done.}";
	const pro = md(rtf);
	has(pro, 'chicken{>>keep the skin if you like<<} tonight[^1] done.');
	has(pro, '[^1]: Serves *two*.');
	const free = md(rtf, { keepComments: false });
	has(free, 'chicken tonight[^1] done.');
	lacks(free, 'skin');
	lacks(free, 'Scrv');
});

test('RTF: Scrivener links and linked comments', () => {
	const rtf = '{\\rtf1 {\\field{\\*\\fldinst{HYPERLINK "scrivlnk://ABC-1"}}{\\fldrslt Bob}} met {\\field{\\*\\fldinst{HYPERLINK "scrivcmt://C1"}}{\\fldrslt Joe}} and {\\field{\\*\\fldinst{HYPERLINK "scrivcmt://F1"}}{\\fldrslt Ann}}.}';
	const comment = (id: string) => id === 'C1' ? { text: 'check name', footnote: false } : id === 'F1' ? { text: 'A footnote.', footnote: true } : null;
	const pro = md(rtf, { comment });
	has(pro, '[[Notes/ABC-1|Bob]] met {==Joe==}{>>check name<<} and Ann[^1].');
	has(pro, '[^1]: A footnote.');
	const free = md(rtf, { comment, keepComments: false, keepLinks: false });
	has(free, 'Bob met Joe and Ann[^1].');
});

test('RTF: Markdown and Obsidian syntax in text is escaped', () => {
	const out = md('{\\rtf1 Price $5 and $10, a*b*c, [[x]], ==hi==, %%c%%, <b>\\par # not heading\\par 1. not list}');
	has(out, 'Price \\$5 and \\$10, a\\*b\\*c, \\[\\[x\\]\\], =\\=hi=\\=, %\\%c%\\%, \\<b>');
	has(out, '\\# not heading');
	has(out, '\\1. not list');
	eq(escapeMd('a_b'), 'a\\_b');
});

test('RTF: malformed input never throws', () => {
	for (const s of ['', '{', '}}}', '{\\rtf1 {\\b open', '\\', "{\\rtf1 \\'zz \\u}", '{\\rtf1 {\\*\\unknown {nested}} ok}']) parseRtf(s);
	has(md('{\\rtf1 {\\*\\unknown {nested}} ok}'), 'ok');
	lacks(md('{\\rtf1 {\\*\\unknown {nested}} ok}'), 'nested');
});

/* ---------- Synthetic Scrivener 3 project ---------- */

const U = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
function syntheticZip(): Uint8Array {
	const scrivx = '<?xml version="1.0" encoding="UTF-8"?>\n<ScrivenerProject Version="2.0" Identifier="X" Creator="SCRMAC-3.3">\n<Binder>\n' +
		'<BinderItem UUID="' + U(1) + '" Type="DraftFolder"><Title>Manuscript</Title><Children>' +
		'<BinderItem UUID="' + U(2) + '" Type="Folder" Created="2026-01-02 10:00:00 +0800"><Title>Chapter One</Title><Children>' +
		'<BinderItem UUID="' + U(3) + '" Type="Text" Created="2026-01-02 10:00:00 +0800" Modified="2026-01-03 11:30:00 +0800"><Title>Arrival: the "dock"</Title>' +
		'<MetaData><LabelID>1</LabelID><StatusID>2</StatusID><IncludeInCompile>Yes</IncludeInCompile><CustomMetaData><MetaDataItem><FieldID>pov</FieldID><Value>Mara</Value></MetaDataItem></CustomMetaData></MetaData>' +
		'<Keywords><KeywordID>7</KeywordID></Keywords></BinderItem>' +
		'<BinderItem UUID="' + U(4) + '" Type="Text"><Title>Night</Title></BinderItem>' +
		'</Children></BinderItem></Children></BinderItem>' +
		'<BinderItem UUID="' + U(5) + '" Type="ResearchFolder"><Title>Research</Title><Children>' +
		'<BinderItem UUID="' + U(6) + '" Type="PDF"><Title>Harbor map</Title></BinderItem>' +
		'<BinderItem UUID="' + U(7) + '" Type="Text"><Title>Ships</Title></BinderItem></Children></BinderItem>' +
		'<BinderItem UUID="' + U(8) + '" Type="TrashFolder"><Title>Trash</Title><Children><BinderItem UUID="' + U(9) + '" Type="Text"><Title>Cut scene</Title></BinderItem></Children></BinderItem>' +
		'</Binder>\n<LabelSettings><Labels><Label ID="-1">No Label</Label><Label ID="1" Color="1 0 0">Action</Label></Labels></LabelSettings>' +
		'<StatusSettings><StatusItems><Status ID="-1">No Status</Status><Status ID="2">First Draft</Status></StatusItems></StatusSettings>' +
		'<Keywords><Keyword ID="7" Color="0 0 1"><Title>harbor</Title></Keyword></Keywords>' +
		'<CustomMetaDataSettings><MetaDataField Type="Text" ID="pov"><Title>Point of view</Title></MetaDataField></CustomMetaDataSettings>\n</ScrivenerProject>';
	const d = 'Novel.scriv/Files/Data/';
	const files: Record<string, Uint8Array> = {
		'Novel.scriv/Novel.scrivx': strToU8(scrivx),
		[d + U(3) + '/content.rtf']: strToU8('{\\rtf1\\ansi\\ansicpg1252 The {\\field{\\*\\fldinst{HYPERLINK "scrivcmt://K1"}}{\\fldrslt dock}} smelled of tar. See {\\field{\\*\\fldinst{HYPERLINK "scrivlnk://' + U(7) + '"}}{\\fldrslt Ships}}.{\\pict\\jpegblip ffd8ffe0}\\par}'),
		[d + U(3) + '/content.comments']: strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Comments><Comment ID="K1" Footnote="No" Color="1 1 0"><![CDATA[{\\rtf1 Too {\\b strong}?}]]></Comment></Comments>'),
		[d + U(3) + '/synopsis.txt']: strToU8('Mara reaches the harbor.'),
		[d + U(3) + '/notes.rtf']: strToU8('{\\rtf1 Check tide tables.\\par Second note line.}'),
		[d + U(4) + '/content.rtf']: strToU8('{\\rtf1 Dark.}'),
		[d + U(6) + '/content.pdf']: strToU8('%PDF-1.4 fake'),
		[d + U(7) + '/content.rtf']: strToU8('{\\rtf1 Brigs and sloops.}'),
		[d + U(9) + '/content.rtf']: strToU8('{\\rtf1 Removed.}'),
		['Novel.scriv/Snapshots/' + U(3) + '.snapshots/index.xml']: strToU8('<?xml version="1.0"?><SnapshotIndexes><Snapshot Date="2026-01-02 12:00:00 +0800"><Title>Before edit</Title><File>2026-01-02-12-00-00+0800.rtf</File></Snapshot></SnapshotIndexes>'),
		['Novel.scriv/Snapshots/' + U(3) + '.snapshots/2026-01-02-12-00-00+0800.rtf']: strToU8('{\\rtf1 The dock was quiet.}'),
		['__MACOSX/Novel.scriv/._Novel.scrivx']: strToU8('junk'),
	};
	return zipSync(files);
}

test('Project: free import keeps text, order, files; Pro items are counted, not leaked', async () => {
	const p = await openProject(filesFromZip(syntheticZip()), xml);
	eq(p.name, 'Novel'); eq(p.version, 3);
	const plan = await planImport(p, opts(FREE), () => false);
	const paths = plan.entries.map((e) => e.path);
	assert(paths.includes('Imports/Novel/Manuscript/01 Chapter One/01 Arrival the dock.md'), paths.join('\n'));
	assert(paths.includes('Imports/Novel/Manuscript/01 Chapter One/02 Night.md'), 'night');
	assert(paths.includes('Imports/Novel/Research/01 Harbor map.pdf'), 'pdf');
	assert(!paths.some((x) => x.includes('Cut scene')), 'trash skipped');
	const a = note(plan, '01 Arrival the dock.md');
	eq(a.content.startsWith('---'), false, 'no properties in free');
	has(a.content, 'The dock smelled of tar. See Ships.');
	lacks(a.content, 'Too'); lacks(a.content, 'tide');
	eq(a.images.length, 1); eq(a.images[0].name, 'Arrival the dock-1.jpg');
	has(a.content, a.images[0].placeholder);
	const s = summarize(plan, FREE);
	has(s.line, '3 notes'); has(s.line, '1 file'); has(s.line, '1 image');
	has(s.proLines.join('|'), '1 synopsis'); has(s.proLines.join('|'), '1 document note'); has(s.proLines.join('|'), '1 comment');
	has(s.proLines.join('|'), '1 internal link'); has(s.proLines.join('|'), '1 snapshot'); has(s.proLines.join('|'), 'labels, status or keywords on 1 document');
	has(s.notes.join(' '), 'Trash (1 items)');
	eq(s.heading, 'Novel · Scrivener 3');
	has(s.detail, 'Draft:'); has(s.detail, 'Research:');
	has(s.binder.join('\n'), 'Manuscript'); has(s.binder.join('\n'), 'Arrival: the "dock"');
	has(s.binder.join('\n'), 'Trash (not imported)');
	const index = note(plan, 'Novel - manuscript order.md');
	// A folder without its own note is listed as plain text; its documents are links.
	has(index.content, '- Chapter One\n');
	has(index.content, '    - [[Imports/Novel/Manuscript/01 Chapter One/01 Arrival the dock|Arrival: the "dock"]]');
	has(index.content, '2 scenes');
	eq(plan.mocPath, 'Imports/Novel/Novel - manuscript order.md');
	eq(plan.sections.draft.documents, 2);
	assert(plan.sections.research.documents >= 1 && plan.sections.research.files >= 1, 'research counts ' + JSON.stringify(plan.sections.research));
});

test('Project: dry-run binder preview stays local and lists Draft vs Research', async () => {
	const p = await openProject(filesFromZip(syntheticZip()), xml);
	const plan = await planImport(p, opts(FREE), () => false);
	eq(plan.projectName, 'Novel');
	eq(plan.version, 3);
	assert(plan.binder.some((b) => b.title === 'Manuscript' && b.kind === 'folder' && b.depth === 0), JSON.stringify(plan.binder));
	assert(plan.binder.some((b) => b.title === 'Research' && b.kind === 'folder'), 'research folder in binder');
	assert(plan.binder.some((b) => b.title === 'Ships' && b.kind === 'document' && (b.words ?? 0) > 0), 'research document words');
	assert(plan.binder.some((b) => b.kind === 'file' && b.title === 'Harbor map'), 'research pdf in binder');
	const skipped = await planImport(p, opts(FREE, { includeResearch: false }), () => false);
	assert(skipped.binder.some((b) => b.kind === 'skipped' && /Research/.test(b.title)), JSON.stringify(skipped.binder));
	eq(skipped.sections.research.documents, 0);
});

test('Project: scene navigation, word counts and richer manuscript order', async () => {
	const p = await openProject(filesFromZip(syntheticZip()), xml);
	const plan = await planImport(p, opts(FREE, { sceneNav: true, wordCount: true }), () => false);
	const arrival = note(plan, '01 Arrival the dock.md').content;
	const night = note(plan, '02 Night.md').content;
	const ships = note(plan, '02 Ships.md').content;
	has(arrival, 'word_count:');
	has(arrival, '[[Imports/Novel/Novel - manuscript order|Manuscript order]]');
	has(arrival, '[[Imports/Novel/Manuscript/01 Chapter One/02 Night|Night]] →');
	lacks(arrival, '←');
	has(night, '← [[Imports/Novel/Manuscript/01 Chapter One/01 Arrival the dock|Arrival: the "dock"]]');
	has(night, 'Manuscript order');
	lacks(night, '→');
	lacks(ships, 'Manuscript order');
	lacks(ships, '←');
	const index = note(plan, 'Novel - manuscript order.md').content;
	has(index, '2 scenes');
	has(index, 'words');
	const off = await planImport(p, opts(FREE, { sceneNav: false, wordCount: false }), () => false);
	lacks(note(off, '01 Arrival the dock.md').content, 'Manuscript order');
	eq(note(off, '01 Arrival the dock.md').content.startsWith('---'), false, 'word count off leaves free notes without properties');
});

test('Project: free preview shows Pro samples without writing them', async () => {
	const p = await openProject(filesFromZip(syntheticZip()), xml);
	const plan = await planImport(p, opts(FREE), () => false);
	const samples = proPreviewLines(plan, FREE).join('\n');
	has(samples, 'Synopsis · Arrival: the "dock": Mara reaches the harbor.');
	has(samples, 'label Action'); has(samples, 'status First Draft'); has(samples, 'keywords harbor');
	has(samples, 'Document notes · Arrival: the "dock":');
	has(samples, 'Snapshots · Arrival: the "dock": 1');
	lacks(note(plan, '01 Arrival the dock.md').content, 'Mara reaches the harbor.');
	lacks(note(plan, '01 Arrival the dock.md').content, 'Check tide tables.');
	eq(proPreviewLines(plan, PRO).length, 0);
	const pro = await planImport(p, opts(PRO, { wordCount: true }), () => false);
	has(note(pro, '01 Arrival the dock.md').content, '---\nword_count:');
	has(note(pro, '01 Arrival the dock.md').content, 'synopsis: "Mara reaches the harbor."');
});

test('Project: Pro keeps metadata, comments, links, notes and snapshots', async () => {
	const p = await openProject(filesFromZip(syntheticZip()), xml);
	const plan = await planImport(p, opts(PRO), () => false);
	const a = note(plan, '01 Arrival the dock.md').content;
	has(a, '---\nsynopsis: "Mara reaches the harbor."\nlabel: "Action"\nstatus: "First Draft"\nkeywords:\n  - "harbor"\npoint_of_view: "Mara"\ninclude_in_compile: true\ncreated: "2026-01-02T10:00:00+08:00"\nmodified: "2026-01-03T11:30:00+08:00"\n---');
	has(a, 'The {==dock==}{>>Too strong?<<} smelled of tar. See [[Imports/Novel/Research/02 Ships|Ships]].');
	has(a, '> [!note] Document notes\n> Check tide tables.\n> \n> Second note line.');
	const snap = note(plan, 'Snapshots/Arrival the dock/2026-01-02 12-00 Before edit.md');
	has(snap.content, 'The dock was quiet.');
	eq(summarize(plan, PRO).proLines.length, 0);
});

test('Project: options and no-overwrite', async () => {
	const p = await openProject(filesFromZip(syntheticZip()), xml);
	const plan = await planImport(p, opts(FREE, { numberPrefix: false, includeResearch: false, includeTrash: true, folder: '' }), (x) => x === 'Novel' || x === 'Novel 2');
	eq(plan.rootPath, 'Novel 3');
	const paths = plan.entries.map((e) => e.path);
	assert(paths.includes('Novel 3/Manuscript/Chapter One/Arrival the dock.md'), paths.join('\n'));
	assert(!paths.some((x) => x.includes('Research')), 'research skipped');
	assert(paths.includes('Novel 3/Trash/Cut scene.md'), 'trash included');
	has(plan.skipped.join(','), 'Research');
});

test('Project: clear errors for wrong inputs', async () => {
	const tryOpen = async (files: Record<string, Uint8Array>) => { try { await openProject(filesFromZip(zipSync(files)), xml); return ''; } catch (e) { assert(e instanceof ProjectOpenError, 'ProjectOpenError, got ' + String(e)); return e.message; } };
	has(await tryOpen({ 'a.txt': strToU8('x') }), 'No Scrivener project found');
	has(await tryOpen({ 'Old.scriv/binder.scrivproj': strToU8('x') }), 'Scrivener 1 project');
	has(await tryOpen({ 'B.scriv/B.scrivx': strToU8('<NotScrivener/>') }), 'not a Scrivener project');
	let msg = '';
	try { filesFromZip(strToU8('not a zip')); } catch (e) { msg = (e as Error).message; }
	assert(msg && !/docx/i.test(msg), 'zip error without docx wording: ' + msg);
	eq(isoDate('2025-03-15 11:06:57 -0400'), '2025-03-15T11:06:57-04:00');
	eq(safeName('a/b:c*?"<>|#^[x]'), 'a b c x');
});

/* ---------- Real projects (third-party samples, only when present locally) ---------- */

const FIX = join(__dirname, '..', '..', 'research', 'scriv-fixtures');
function folderFiles(dir: string): ProjectFiles {
	const paths: string[] = [];
	const base = join(dir, '..');
	const walk = (d: string) => { for (const n of readdirSync(d)) { const q = join(d, n); if (statSync(q).isDirectory()) walk(q); else paths.push(relative(base, q).split('\\').join('/')); } };
	walk(dir);
	return { paths, read: async (x) => new Uint8Array(readFileSync(join(base, x))) };
}
function asZip(dir: string): ProjectFiles {
	const f = folderFiles(dir);
	const entries: Record<string, Uint8Array> = {};
	for (const x of f.paths) entries[x] = new Uint8Array(readFileSync(join(dir, '..', x)));
	return filesFromZip(zipSync(entries));
}

const real = (rel: string) => join(FIX, rel);
const realOk = existsSync(FIX);
if (!realOk) console.log('# real Scrivener samples not found, skipping those tests');

if (realOk) {
	test('Real Scrivener 3 project (Mac, 3.4): links, statuses, PDFs, folders', async () => {
		const p = await openProject(asZip(real('scrivenite/tests/data/TestScrivProject.scriv')), xml);
		eq(p.version, 3);
		const free = await planImport(p, opts(FREE), () => false);
		const scene = note(free, 'Manuscript/01 Chapter/01 Scene/01 Scene.md').content;
		eq(scene.trim(), 'Bob liked Joe.\n\nThey both lived in Jacksonville');
		const pro = await planImport(p, opts(PRO), () => false);
		has(note(pro, '01 Scene/01 Scene.md').content, '[[Imports/TestScrivProject/Characters/01 Bob|Bob]] liked [[Imports/TestScrivProject/Characters/02 Joe|Joe]].');
		has(note(pro, '01 Scene/01 Scene.md').content, 'status: "First Draft"');
		assert(free.entries.some((e) => e.path.endsWith('01 Standard Manuscript.pdf')), 'research pdf');
		const nf = note(free, 'Novel Format.md').content;
		has(nf, '- Inside the “Manuscript” folder');
		has(nf, '    - *Note*: The “Manuscript” folder');
		has(nf, '        1. Select the “Bookmarks” pane');
		lacks(nf, 'Palatino'); lacks(nf, '\\\\');
	});

	test('Real Scrivener 3 project (Windows, 3.1)', async () => {
		const p = await openProject(folderFiles(real('PRONOM_Research/Submissions/Scrivener/Samples/Scrivener3-s02.scriv')), xml);
		const plan = await planImport(p, opts(FREE), () => false);
		assert(plan.documents >= 3 && plan.words > 500, 'docs ' + plan.documents + ' words ' + plan.words);
		for (const e of plan.entries) if (e.kind === 'note') { lacks(e.content, '\\fs'); lacks(e.content, 'fonttbl'); }
	});

	test('Real Scrivener 2 project: inline annotation, custom metadata, synopses', async () => {
		const p = await openProject(folderFiles(real('PRONOM_Research/Submissions/Scrivener/Samples/Scrivener2-s02.scriv')), xml);
		eq(p.version, 2);
		const free = await planImport(p, opts(FREE), () => false);
		const f = note(free, '01 Sample Recipe.md').content;
		has(f, 'chicken breasts or tenders, boneless and skinless\n');
		lacks(f, 'skin if you prefer'); lacks(f, 'Scrv');
		const pro = await planImport(p, opts(PRO), () => false);
		const r = note(pro, '01 Sample Recipe.md').content;
		has(r, 'skinless{>>really, no reason you couldn’t keep on the skin if you prefer it that way<<}');
		has(r, 'synopsis: "A ridiculously boring recipe to saute some chicken."');
		has(r, 'source: "This template"');
		has(note(pro, '01 Fake Sauce.md').content, 'keywords:\n  - "stove top"', 'nested project keyword');
		has(r, '> [!note] Document notes');
		assert(pro.documents > free.documents, 'Pro creates notes for synopsis-only folders');
	});

	test('Real Scrivener 2 project (MultiMarkdown sample, 2010)', async () => {
		const p = await openProject(folderFiles(real('MultiMarkdown-Gallery/Sample-Document/sample.scriv')), xml);
		const plan = await planImport(p, opts(PRO), () => false);
		assert(plan.documents >= 10, 'docs ' + plan.documents);
		for (const e of plan.entries) if (e.kind === 'note') lacks(e.content, '\\rtf');
	});
}

/* ---------- License ---------- */

test('License: checkout is open and the shipped config carries the Binderwise Pro ids', async () => {
	eq(CHECKOUT_READY, true, 'checkout opened 2026-12-16');
	has(CHECKOUT_URL, 'product=binderwise-pro');
	eq(DEFAULT_LICENSE_CONFIG.productId, '092059f7-f20d-4492-af68-e76e781880f5', 'Binderwise Pro product id');
	eq(DEFAULT_LICENSE_CONFIG.benefitId, '44fca629-2d8c-4cb7-b8bd-7a522c900a8b', 'Binderwise Pro license benefit id');
	const lm = new LicenseManager({ ...EMPTY_LICENSE }, DEFAULT_LICENSE_CONFIG, async () => ({ status: 200, json: {} }), () => Date.now(), async () => {}, () => 0);
	const st = await lm.activate('SOME-KEY', 'x');
	assert(!lm.isPro(), 'an unconfirmed key does not unlock Pro');
	lacks(st.message ?? '', 'not on sale yet');
	for (const other of ['3666066b-cdd2-464e-91ff-d4c03f98a91b', 'b91d76b3-34c4-443c-ad8a-c9e8264bee8a', '5ec5a70e-bb98-4923-b040-5c5679f9daa8', '3ee8f2d9-246f-4e6f-8c5e-e4336400503a'])
		assert(DEFAULT_LICENSE_CONFIG.benefitId !== other, 'benefit must not be another FormChime plugin\'s');
});

test('License: with real IDs, only the Binderwise benefit unlocks Pro', async () => {
	const cfg = { ...DEFAULT_LICENSE_CONFIG, productId: '11111111-1111-1111-1111-111111111111', benefitId: '22222222-2222-2222-2222-222222222222' };
	const polar = (benefit: string): HttpPost => async (url) => url.endsWith('/activate')
		? { status: 200, json: { id: 'act-1' } }
		: { status: 200, json: { status: 'granted', organization_id: cfg.organizationId, benefit_id: benefit, expires_at: null } };
	const wrong = new LicenseManager({ ...EMPTY_LICENSE }, cfg, polar('33333333-3333-3333-3333-333333333333'), () => Date.now(), async () => {}, () => 0);
	await wrong.activate('KEY', 'x');
	assert(!wrong.isPro(), 'other product key must not unlock');
	const right = new LicenseManager({ ...EMPTY_LICENSE }, cfg, polar(cfg.benefitId), () => Date.now(), async () => {}, () => 0);
	await right.activate('KEY', 'x');
	assert(right.isPro(), 'matching benefit unlocks');
	eq(await checkRegion(async () => ({ status: 200, json: { blocked: true } }), 10, () => new Promise(() => {})), 'blocked');
	eq(await checkRegion(async () => ({ status: 500, json: null }), 10, () => new Promise(() => {})), 'error');
});

/* ---------- Import offer ---------- */

test('Import offer: shows only for a free import with skipped Pro items', () => {
	const base = { isPro: false, dismissed: false, shownThisSession: false, proLines: ['1 synopsis', '1 document note'] };
	eq(importOfferText(base), 'This project had 1 synopsis and 1 document note that Binderwise Pro keeps.');
	eq(importOfferText({ ...base, proLines: ['1 synopsis'] }), 'This project had 1 synopsis that Binderwise Pro keeps.');
	eq(importOfferText({ ...base, proLines: [] }), null);
	eq(importOfferText({ ...base, isPro: true }), null);
	eq(importOfferText({ ...base, dismissed: true }), null);
	eq(importOfferText({ ...base, shownThisSession: true }), null);
	eq(SEE_PRO_LABEL, 'See Binderwise Pro');
	eq(DONT_SHOW_AGAIN_LABEL, "Don't show again");
	eq(PREVIEW_FINISH_FIRST, 'Finish this import first, then open Settings → Binderwise to unlock Pro.');
	eq(crossPluginVisible(false, true), true);
	eq(crossPluginVisible(true, true), false);
	eq(crossPluginVisible(false, false), false);
});

test('Import offer: notice buttons and the cross-plugin line', () => {
	class El {
		children: El[] = []; cls = ''; text = ''; attrs: Record<string, string> = {}; tag = 'div';
		private l: Array<(ev: { preventDefault: () => void }) => void> = [];
		createDiv(o?: { cls?: string; text?: string }): El { return this.createEl('div', o); }
		createSpan(o?: { cls?: string; text?: string }): El { return this.createEl('span', o); }
		createEl(tag: string, o?: { cls?: string; text?: string; attr?: Record<string, string> }): El {
			const n = new El(); n.tag = tag; n.cls = o?.cls ?? ''; n.text = o?.text ?? ''; n.attrs = { ...(o?.attr ?? {}) }; this.children.push(n); return n;
		}
		addEventListener(_t: 'click', fn: (ev: { preventDefault: () => void }) => void): void { this.l.push(fn); }
		click(): void { for (const f of this.l) f({ preventDefault() {} }); }
	}
	const root = new El();
	let opened = 0, dismissed = 0;
	const box = renderImportOffer(root, 'X', { open: () => { opened++; }, dismiss: () => { dismissed++; } });
	const all = (n: El): El[] => [n, ...n.children.flatMap(all)];
	const buttons = all(box).filter((n) => n.tag === 'button');
	eq(box.cls, 'binderwise-notice-pro');
	eq(box.children[0]?.text, 'X');
	eq(buttons.length, 2);
	eq(buttons[0]?.text, SEE_PRO_LABEL);
	eq(buttons[1]?.text, DONT_SHOW_AGAIN_LABEL);
	buttons[0]?.click(); buttons[1]?.click();
	eq(opened, 1); eq(dismissed, 1);
	const openedUrls: string[] = [];
	const line = renderCrossPluginLine(root, (u) => { openedUrls.push(u); });
	const text = all(line).map((n) => n.text).join('');
	eq(text, CROSS_PLUGIN_BEFORE + CROSS_PLUGIN_IMPORTWISE + CROSS_PLUGIN_MID + CROSS_PLUGIN_PASSAGEWISE + CROSS_PLUGIN_AFTER + CROSS_PLUGIN_MID2 + CROSS_PLUGIN_SHEETWISE + CROSS_PLUGIN_AFTER2);
	const links = all(line).filter((n) => n.tag === 'a');
	eq(links.length, 3);
	eq(links[2]?.attrs.href, 'obsidian://show-plugin?id=sheetwise');
	eq(links[0]?.attrs.href, 'obsidian://show-plugin?id=importwise');
	eq(links[1]?.attrs.href, 'obsidian://show-plugin?id=passagewise');
	links[0]?.click(); links[1]?.click();
	links[2]?.click();
	eq(openedUrls.join(','), 'obsidian://show-plugin?id=importwise,obsidian://show-plugin?id=passagewise,obsidian://show-plugin?id=sheetwise');
});

void Promise.all(jobs).then(() => {
	for (const f of failures) console.error('not ok - ' + f);
	console.log(passed + ' passed, ' + failures.length + ' failed');
	process.exit(failures.length ? 1 : 0);
});
