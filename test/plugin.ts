import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { DOMParser } from '@xmldom/xmldom';
import { App, TFile, notices } from './obsidian-mock';
import BinderwisePlugin, { Source } from '../src/main';
import { filesFromZip } from '../src/project';
import { CHECKOUT_READY } from '../src/license/checkout';

(globalThis as unknown as { DOMParser: unknown }).DOMParser = DOMParser;
(globalThis as unknown as { window: unknown }).window = { setTimeout, open: () => {} };
const fail = (m: string) => { console.error('not ok - ' + m); process.exit(1); };
const assert = (c: unknown, m: string) => { if (!c) fail(m); };

const U = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
function novelZip(): Uint8Array {
	const scrivx = '<?xml version="1.0" encoding="UTF-8"?>\n<ScrivenerProject Version="2.0" Creator="SCRWIN-3.1"><Binder>' +
		'<BinderItem UUID="' + U(1) + '" Type="DraftFolder"><Title>Draft</Title><Children>' +
		'<BinderItem UUID="' + U(2) + '" Type="Text"><Title>Opening</Title><MetaData><StatusID>1</StatusID></MetaData></BinderItem>' +
		'<BinderItem UUID="' + U(3) + '" Type="Text"><Title>Opening</Title></BinderItem>' +
		'</Children></BinderItem>' +
		'<BinderItem UUID="' + U(4) + '" Type="ResearchFolder"><Title>Research</Title><Children>' +
		'<BinderItem UUID="' + U(5) + '" Type="Image"><Title>Map</Title></BinderItem></Children></BinderItem>' +
		'</Binder><StatusSettings><StatusItems><Status ID="1">To Do</Status></StatusItems></StatusSettings></ScrivenerProject>';
	const d = 'Novel.scriv/Files/Data/';
	const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	return zipSync({
		'Novel.scriv/Novel.scrivx': strToU8(scrivx),
		[d + U(2) + '/content.rtf']: strToU8('{\\rtf1\\ansi The {\\b harbor} at dawn.{\\pict\\pngblip 89504e470d0a1a0a}\\par}'),
		[d + U(2) + '/synopsis.txt']: strToU8('Mara arrives.'),
		[d + U(3) + '/content.rtf']: strToU8('{\\rtf1\\ansi Second opening.}'),
		[d + U(5) + '/content.png']: png,
	});
}
const zipSource = (name: string, bytes: Uint8Array): Source => ({ name, size: bytes.length, open: async () => filesFromZip(bytes) });

void (async () => {
	const app = new App();
	const plugin = new BinderwisePlugin(app as never, { id: 'binderwise' } as never);
	(plugin as unknown as { app: App }).app = app;
	await plugin.onload();
	const ids = (plugin as unknown as { commands: Array<{ id: string }> }).commands.map((c) => c.id);
	assert(ids.join(',') === 'import-project,import-open-zip,open-pro-settings', 'commands: ' + ids.join(','));
	assert(CHECKOUT_READY === true, 'checkout opened 2026-12-16');
	assert(!plugin.isPro(), 'free by default');

	// Preview reads the project but writes nothing.
	const plan = await plugin.importSource(zipSource('Novel.zip', novelZip()));
	assert(plan, 'plan built: ' + notices.join(' | '));
	assert(app.vault.files.size === 0, 'preview must not write');
	assert(plan!.projectName === 'Novel' && plan!.binder.length > 0, 'preview includes project and binder');
	assert(plan!.proPreview.synopses.some((s) => s.text.includes('Mara arrives')), 'free preview samples synopsis without writing it');
	assert(plan!.sections.draft.documents === 2 && plan!.sections.research.files === 1, 'draft vs research counts');

	const written = await plugin.writePlan(plan!);
	const first = written.first;
	const paths = [...app.vault.files.keys()].sort();
	assert(paths.includes('Novel/Draft/01 Opening.md') && paths.includes('Novel/Draft/02 Opening.md'), 'numbered notes, duplicate titles kept: ' + paths.join(', '));
	assert(paths.includes('Novel/Research/01 Map.png'), 'research image copied: ' + paths.join(', '));
	assert(paths.includes('Novel/Novel - manuscript order.md'), 'manuscript index');
	const opening = (app.vault.getAbstractFileByPath('Novel/Draft/01 Opening.md') as TFile).data as string;
	assert(opening.includes('The **harbor** at dawn.'), 'formatting: ' + opening);
	assert(!opening.includes('\uFDD0') && /!\[\[Opening-1\.png\]\]/.test(opening), 'image saved and linked: ' + opening);
	assert(opening.includes('word_count:'), 'free import keeps word count: ' + opening);
	assert(!opening.includes('synopsis:') && !opening.includes('status:'), 'free import has no Pro properties');
	assert(opening.includes('Manuscript order') && opening.includes('02 Opening'), 'scene navigation on first draft note: ' + opening);
	assert(written.moc && written.moc.path === 'Novel/Novel - manuscript order.md', 'manuscript note returned');
	assert(first && first.path === 'Novel/Draft/01 Opening.md', 'first note ' + first?.path);
	const moc = (app.vault.getAbstractFileByPath('Novel/Novel - manuscript order.md') as TFile).data as string;
	assert(moc.includes('2 scenes'), 'manuscript summary: ' + moc);

	// Importing again never overwrites: the project gets a new folder.
	const again = await plugin.importSource(zipSource('Novel.zip', novelZip()));
	assert(again!.rootPath === 'Novel 2', 'second import root ' + again!.rootPath);
	await plugin.writePlan(again!);
	assert(app.vault.getAbstractFileByPath('Novel 2/Draft/01 Opening.md'), 'second import written');
	assert((app.vault.getAbstractFileByPath('Novel/Draft/01 Opening.md') as TFile).data === opening, 'first import untouched');

	// Wrong input: clear message, nothing written.
	const before = app.vault.files.size;
	const n0 = notices.length;
	const bad = await plugin.importSource(zipSource('notes.zip', zipSync({ 'a.txt': strToU8('x') })));
	assert(bad === null && app.vault.files.size === before && notices.slice(n0).some((n) => /No Scrivener project found/.test(n)), 'bad zip message: ' + notices.slice(n0).join(' | '));

	// Real Scrivener project (third-party sample), if present locally.
	const real = join(__dirname, '..', '..', 'research', 'scriv-fixtures', 'scrivenite', 'tests', 'data', 'TestScrivProject.scriv');
	if (existsSync(real)) {
		const files: Record<string, Uint8Array> = {};
		const base = join(real, '..');
		const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files[relative(base, p).split('\\').join('/')] = new Uint8Array(readFileSync(p)); } };
		walk(real);
		const rp = await plugin.importSource(zipSource('TestScrivProject.zip', zipSync(files)));
		assert(rp && rp.documents >= 10, 'real project planned');
		await plugin.writePlan(rp!);
		assert(app.vault.getAbstractFileByPath('TestScrivProject/Manuscript/01 Chapter/01 Scene/01 Scene.md'), 'real project written');
		assert(app.vault.getAbstractFileByPath('TestScrivProject/Front Matter/03 Ebook/01 Cover.png'), 'real research image written');
	} else console.log('# real sample not found, skipped');
	console.log('plugin smoke test passed');
})().catch((e) => fail(String(e instanceof Error ? e.stack : e)));
