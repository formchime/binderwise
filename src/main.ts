import {
	App, ButtonComponent, FuzzyMatch, FuzzySuggestModal, Menu, Modal, Notice, Platform, Plugin, PluginSettingTab, Setting,
	SettingDefinitionGroup, SettingDefinitionItem, TAbstractFile, TFile, TFolder, normalizePath, requestUrl, requireApiVersion,
} from 'obsidian';
import { filesFromZip, ImportOptions, openProject, Plan, planImport, ProjectFiles, ProjectOpenError, proPreviewLines, summarize } from './project';
import { XmlParser } from './xml';
import { LicenseManager, DEFAULT_LICENSE_CONFIG } from './license/licenseManager';
import { EMPTY_LICENSE, HttpPost, LicenseCache } from './license/types';
import { KeyStore, selectKeyStore } from './license/keyStore';
import { BuyGate } from './license/buyGate';
import { CHECKOUT_READY, CHECKOUT_URL } from './license/checkout';
import { ConsentState, openCheckoutIfConsented } from './license/consent';
import { buildConsentBlock } from './license/consentUi';
import { obsidianHttpGetJson } from './license/obsidianHttp';
import { appLocalStore, buildDeviceLabel, getDeviceCode } from './license/deviceLabel';
import {
	PREVIEW_FINISH_FIRST, SEE_PRO_LABEL, crossPluginVisible, importOfferText,
	renderCrossPluginLine, renderImportOffer,
} from './importOffer';
import {
	OBSIDIAN_BUNDLE_URL, appendBundleButton, renderComparisonTable, renderLicenseFeedback,
	renderMilestoneNotice, shouldShowMilestoneOffer,
} from './upgradeUi';

interface Settings {
	folder: string;
	numberPrefix: boolean;
	includeResearch: boolean;
	includeTrash: boolean;
	underline: boolean;
	openAfter: boolean;
	openMocAfter: boolean;
	sceneNav: boolean;
	wordCount: boolean;
	/** Pro features the user wants when Pro is active. */
	keepMetadata: boolean;
	keepDocNotes: boolean;
	keepComments: boolean;
	keepLinks: boolean;
	keepSnapshots: boolean;
	/** The Pro line in the import notice was turned off with "Don't show again". */
	importOfferDismissed: boolean;
	freeUseCount: number;
	milestoneOfferDismissed: boolean;
	license: LicenseCache;
}

const DEFAULTS: Settings = {
	folder: '',
	numberPrefix: true,
	includeResearch: true,
	includeTrash: false,
	underline: true,
	openAfter: true,
	openMocAfter: true,
	sceneNav: true,
	wordCount: true,
	keepMetadata: true,
	keepDocNotes: true,
	keepComments: true,
	keepLinks: true,
	keepSnapshots: true,
	importOfferDismissed: false,
	freeUseCount: 0,
	milestoneOfferDismissed: false,
	license: { ...EMPTY_LICENSE },
};

/** Other FormChime plugins, shown as plain links in settings (static, no network). */
const MORE_PLUGINS = [
	{ id: 'importwise', name: 'Importwise', desc: 'Import Word .docx files as clean Markdown notes.' },
	{ id: 'docxwise', name: 'Docxwise', desc: 'Export notes to clean .docx files without Pandoc.' },
	{ id: 'passagewise', name: 'Passagewise', desc: 'Import ebook highlights into one note per book, without duplicates.' },
	{ id: 'streakwise', name: 'Streakwise', desc: 'A habit heatmap and streak tracker for your daily notes.' },
	{ id: 'sheetwise', name: 'Sheetwise', desc: 'Import Excel and CSV files as Markdown tables or notes with properties.' },
];

/** US$39 six-plugin bundle page. Static link to formchime.com, opened in a new window like the Terms link; nothing is fetched. */
export const BUNDLE_URL = 'https://formchime.com/obsidian-bundle/';
export const BUNDLE_ROW_NAME = 'Obsidian Pro Bundle: 6 plugins, US$39';
export const BUNDLE_ROW_DESC = 'Or choose the Obsidian Pro Bundle (6 plugins, US$39 once), which includes Binderwise Pro. One purchase unlocks Pro in all six FormChime plugins: Binderwise, Sheetwise, Importwise, Passagewise, Streakwise and Docxwise. US$39 once instead of US$76 bought separately. Polar sends one license key per plugin.';
function bundleRow(visible?: () => boolean): Row {
	return { name: BUNDLE_ROW_NAME, desc: BUNDLE_ROW_DESC, visible,
		build: (st: Setting) => st.addButton((b) => b.setButtonText('See the bundle').onClick(() => { window.open(BUNDLE_URL); })) };
}

const PRO_SUMMARY = 'synopses, labels, status, keywords and custom metadata as properties; document notes; comments and inline annotations; internal links as wikilinks; snapshots';

const httpPost: HttpPost = async (url, body) => {
	const res = await requestUrl({ url, method: 'POST', contentType: 'application/json', headers: { 'Polar-Version': '2026-10' }, body: JSON.stringify(body), throw: false });
	let json: unknown = null;
	try { json = res.json; } catch { json = null; }
	return { status: res.status, json };
};

/** The built-in DOMParser (desktop and mobile). */
const browserXml: XmlParser = {
	parse: (s) => {
		const doc = new DOMParser().parseFromString(s, 'application/xml');
		if (doc.getElementsByTagName('parsererror').length) throw new ProjectOpenError('The project file (.scrivx) is damaged.');
		return doc;
	},
};

function sizeLabel(bytes: number): string {
	return bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

const toBuffer = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

/** A project to import: a zip backup (device or vault) or a .scriv folder picked on desktop. */
export interface Source { name: string; size: number; open: () => Promise<ProjectFiles> }

type PickItem = { kind: 'zip' } | { kind: 'folder' } | { kind: 'vault'; file: TFile };

class ProjectPickerModal extends FuzzySuggestModal<PickItem> {
	constructor(app: App, private files: TFile[], private onChoose: (item: PickItem) => void) {
		super(app);
		this.setPlaceholder('Choose a Scrivener project to import');
		this.setInstructions([
			{ command: '↑↓', purpose: 'to navigate' },
			{ command: '↵', purpose: 'to choose' },
			{ command: 'esc', purpose: 'to dismiss' },
		]);
	}
	getItems(): PickItem[] {
		const items: PickItem[] = [{ kind: 'zip' }];
		if (Platform.isDesktopApp) items.push({ kind: 'folder' });
		return [...items, ...this.files.map((file): PickItem => ({ kind: 'vault', file }))];
	}
	getItemText(item: PickItem): string {
		if (item.kind === 'zip') return 'Choose a Scrivener backup (.zip) on this device…';
		if (item.kind === 'folder') return 'Choose a .scriv project folder on this device…';
		return item.file.path;
	}
	renderSuggestion(match: FuzzyMatch<PickItem>, el: HTMLElement): void {
		super.renderSuggestion(match, el);
		const item = match.item;
		const note = item.kind === 'zip' ? 'Scrivener: File → Back Up → Back Up To…, with "Back up as zip file" ticked. Read once, not copied into your vault.'
			: item.kind === 'folder' ? 'Windows: pick the .scriv folder. Mac: Scrivener projects are packages, so use a zip backup instead.'
				: sizeLabel(item.file.stat.size);
		el.createDiv({ cls: 'binderwise-suggestion-note', text: note });
	}
	onChooseItem(item: PickItem): void { this.onChoose(item); }
}

/** Shows what will be created, and what Pro would keep for this project, before anything is written. */
export class PreviewModal extends Modal {
	private importing = false;
	constructor(private plugin: BinderwisePlugin, private source: Source, private plan: Plan, private opts: ImportOptions) { super(plugin.app); }

	onOpen(): void {
		const { contentEl } = this;
		this.setTitle('Import “' + this.source.name + '”');
		contentEl.addClass('binderwise-preview');
		const sum = summarize(this.plan, this.opts.pro);
		contentEl.createEl('p', { cls: 'binderwise-heading', text: sum.heading });
		contentEl.createEl('p', { cls: 'binderwise-stats', text: sum.line });
		if (sum.detail) contentEl.createEl('p', { cls: 'binderwise-detail', text: sum.detail });
		contentEl.createEl('p', { cls: 'binderwise-where', text: 'Creates the folder “' + this.plan.rootPath + '”. Nothing in your vault is overwritten.' });
		if (sum.binder.length) {
			const tree = contentEl.createEl('details', { cls: 'binderwise-binder' });
			tree.createEl('summary', { text: 'Binder (' + this.plan.binder.length + (this.plan.binder.length === 1 ? ' item' : ' items') + ')' });
			const ul = tree.createEl('ul');
			for (const line of this.plan.binder) {
				const words = line.words ? ' · ' + line.words.toLocaleString('en-US') + (line.words === 1 ? ' word' : ' words') : '';
				ul.createEl('li', { cls: 'binderwise-binder-item binderwise-depth-' + Math.min(line.depth, 8), text: line.title + words });
			}
			if (this.plan.binder.length >= 200) tree.createEl('p', { cls: 'binderwise-where', text: 'Showing the first 200 binder items.' });
		}
		if (sum.proLines.length) {
			const box = contentEl.createDiv({ cls: 'binderwise-pro-box' });
			box.createEl('p', { text: 'This project also has ' + listJoin(sum.proLines) + '. The free version imports the text without them; Binderwise Pro keeps them.' });
			const samples = proPreviewLines(this.plan, this.opts.pro);
			if (samples.length) {
				const ul = box.createEl('ul', { cls: 'binderwise-pro-samples' });
				for (const line of samples) ul.createEl('li', { text: line });
			}
			new Setting(box).addButton((b) => b.setButtonText(SEE_PRO_LABEL).onClick(() => {
				// Settings is a modal too, and Obsidian shows one modal at a time. Stay in this
				// preview so Import still writes the project, and say where to open Pro afterwards.
				if (!box.querySelector('.binderwise-preview-next')) {
					box.createEl('p', { cls: 'binderwise-preview-next', text: PREVIEW_FINISH_FIRST });
				}
				contentEl.querySelector<HTMLElement>('.mod-cta')?.focus();
			}));
			if (crossPluginVisible(this.plugin.isPro(), true)) {
				renderCrossPluginLine(contentEl, (u) => { window.open(u); });
			}
		}
		if (sum.notes.length) {
			const ul = contentEl.createEl('ul', { cls: 'binderwise-warnings' });
			for (const w of sum.notes) ul.createEl('li', { text: w });
		}
		if (this.plan.preview) {
			const preview = contentEl.createEl('details', { cls: 'binderwise-preview-text' });
			preview.createEl('summary', { text: 'Preview the Markdown' });
			const text = this.plan.preview.replace(/\uFDD0(\d+)\uFDD1/g, '![image]');
			preview.createEl('pre', { text: text.length > 4000 ? text.slice(0, 4000) + '\n…' : text });
		}
		new Setting(contentEl)
			.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton((b: ButtonComponent) => b.setButtonText('Import').setCta().onClick(async () => {
				if (this.importing) return;
				this.importing = true;
				b.setDisabled(true);
				try {
					const written = await this.plugin.writePlan(this.plan);
					this.close();
					const message = 'Imported “' + this.source.name + '” into ' + this.plan.rootPath + '.';
					const offer = importOfferText({
						isPro: this.plugin.isPro(),
						dismissed: this.plugin.settings.importOfferDismissed,
						shownThisSession: this.plugin.importOfferShown,
						proLines: summarize(this.plan, this.opts.pro).proLines,
					});
					if (offer) {
						const fragment = createFragment();
						fragment.appendText(message);
						let notice: Notice | undefined;
						renderImportOffer(fragment, offer, {
							open: () => { notice?.hide(); this.plugin.openProSettings(); },
							dismiss: () => {
								notice?.hide();
								this.plugin.settings.importOfferDismissed = true;
								void this.plugin.saveSettings();
							},
						});
						if (crossPluginVisible(this.plugin.isPro(), true)) {
							renderCrossPluginLine(fragment, (u) => { window.open(u); });
						}
						this.plugin.importOfferShown = true;
						notice = new Notice(fragment, 15000);
					} else new Notice(message);
					if (!this.plugin.isPro()) {
						this.plugin.settings.freeUseCount = (this.plugin.settings.freeUseCount ?? 0) + 1;
						if (!offer && shouldShowMilestoneOffer({
							isPro: false,
							dismissed: this.plugin.settings.milestoneOfferDismissed,
							freeUseCount: this.plugin.settings.freeUseCount,
							threshold: 2,
						})) {
							this.plugin.settings.milestoneOfferDismissed = true;
							const mFrag = createFragment();
							let mNotice: Notice | undefined;
							renderMilestoneNotice(mFrag, {
								text: "You've imported 2 Scrivener projects with Binderwise. Pro keeps synopses, metadata, document notes, comments, internal links & snapshots — US$12 once, or all 6 FormChime plugins for US$39.",
								proLabel: 'Get Binderwise Pro',
							}, {
								openPro: () => { mNotice?.hide(); this.plugin.openProSettings(); },
								openBundle: () => { mNotice?.hide(); window.open(OBSIDIAN_BUNDLE_URL); },
								dismiss: () => { mNotice?.hide(); },
							});
							mNotice = new Notice(mFrag, 14000);
						}
						void this.plugin.saveSettings();
					}
					const open = this.plugin.settings.openMocAfter && written.moc ? written.moc
						: this.plugin.settings.openAfter ? written.first : null;
					if (open) await this.app.workspace.getLeaf(false).openFile(open);
				} catch (e) {
					console.error('Binderwise: import failed', e);
					new Notice('Could not import “' + this.source.name + '”: ' + ((e as Error).message || String(e)), 10000);
					this.importing = false;
					b.setDisabled(false);
				}
			}));
	}

	onClose(): void { this.contentEl.empty(); }
}

function listJoin(items: string[]): string {
	return items.length <= 1 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

/** Files picked with a directory input (desktop). Paths keep the .scriv folder name at the front. */
function filesFromFileList(list: File[]): ProjectFiles {
	const map = new Map<string, File>();
	for (const f of list) {
		const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
		map.set(rel.split('\\').join('/'), f);
	}
	return { paths: [...map.keys()], read: async (p) => new Uint8Array(await map.get(p)!.arrayBuffer()) };
}

export default class BinderwisePlugin extends Plugin {
	settings!: Settings;
	license!: LicenseManager;
	keyStore!: KeyStore;
	deviceCode = '';
	deviceLabel = '';
	private busy = false;
	private settingTab!: BinderwiseSettingTab;
	/** Post-import Pro line already shown this session. Not saved. */
	importOfferShown = false;

	async onload() {
		await this.loadSettings();
		this.deviceCode = getDeviceCode(appLocalStore(this.app));
		this.deviceLabel = buildDeviceLabel(Platform, this.deviceCode);
		this.license = new LicenseManager(this.settings.license, DEFAULT_LICENSE_CONFIG, httpPost, () => Date.now(), async (cache) => {
			this.keyStore.save(cache.key);
			this.settings.license = cache;
			await this.saveSettings();
		}, () => performance.now(), (ms) => new Promise((r) => window.setTimeout(r, ms)));
		this.license.setDeviceLabel(this.deviceLabel);

		this.addRibbonIcon('book-open-text', 'Import a Scrivener project', () => this.openPicker());
		this.addCommand({ id: 'import-project', name: 'Import a Scrivener project', callback: () => this.openPicker() });
		this.addCommand({
			id: 'import-open-zip',
			name: 'Import the open Scrivener backup',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension.toLowerCase() !== 'zip') return false;
				if (!checking) void this.importSource(this.vaultSource(file));
				return true;
			},
		});
		this.addCommand({ id: 'open-pro-settings', name: 'Upgrade to Pro or enter license key', callback: () => this.openProSettings() });
		this.registerEvent(this.app.workspace.on('file-menu', (menu: Menu, file: TAbstractFile) => {
			if (file instanceof TFile && file.extension.toLowerCase() === 'zip') {
				menu.addItem((item) => item.setTitle('Import as Scrivener project').setIcon('book-open-text').onClick(() => void this.importSource(this.vaultSource(file))));
			}
		}));
		this.settingTab = new BinderwiseSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		if (this.settings.license.key) this.app.workspace.onLayoutReady(() => { void this.license.onLoad(); });
	}

	isPro(): boolean { return this.license.isPro(); }

	/** Opens this plugin's settings tab on the Pro section, where Pro can be bought or a key entered. */
	openProSettings() {
		const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
		if (setting) { setting.open(); setting.openTabById(this.manifest.id); this.settingTab.scrollToPro(); }
		else new Notice('Open Settings → Binderwise to get Pro or enter a license key.');
	}

	options(): ImportOptions {
		const s = this.settings;
		const pro = this.isPro();
		return {
			folder: s.folder, numberPrefix: s.numberPrefix, includeResearch: s.includeResearch, includeTrash: s.includeTrash, underline: s.underline,
			sceneNav: s.sceneNav, wordCount: s.wordCount,
			pro: { metadata: pro && s.keepMetadata, docNotes: pro && s.keepDocNotes, comments: pro && s.keepComments, links: pro && s.keepLinks, snapshots: pro && s.keepSnapshots },
		};
	}

	private vaultSource(file: TFile): Source {
		return { name: file.name, size: file.stat.size, open: async () => filesFromZip(new Uint8Array(await this.app.vault.readBinary(file))) };
	}

	openPicker() {
		const files = this.app.vault.getFiles().filter((f) => f.extension.toLowerCase() === 'zip').sort((a, b) => b.stat.mtime - a.stat.mtime);
		new ProjectPickerModal(this.app, files, (item) => {
			if (item.kind === 'vault') void this.importSource(this.vaultSource(item.file));
			else this.pickDevice(item.kind === 'folder');
		}).open();
	}

	/** System file picker. The project is read once and not copied into the vault. */
	pickDevice(folder: boolean) {
		activeDocument.querySelectorAll('input.binderwise-file-input').forEach((el) => el.remove());
		const attr: Record<string, string> = folder ? { webkitdirectory: '', directory: '' } : { accept: '.zip,application/zip' };
		const input = activeDocument.body.createEl('input', { type: 'file', attr, cls: 'binderwise-file-input' });
		const cleanup = () => input.remove();
		input.addEventListener('change', () => {
			const picked = Array.from(input.files ?? []);
			cleanup();
			if (!picked.length) return;
			if (folder) {
				const name = ((picked[0] as File & { webkitRelativePath?: string }).webkitRelativePath || picked[0].name).split('/')[0];
				const size = picked.reduce((a, f) => a + f.size, 0);
				void this.importSource({ name, size, open: async () => filesFromFileList(picked) });
			} else {
				const f = picked[0];
				void this.importSource({ name: f.name, size: f.size, open: async () => filesFromZip(new Uint8Array(await f.arrayBuffer())) });
			}
		}, { once: true });
		input.addEventListener('cancel', cleanup, { once: true });
		input.click();
	}

	/** Reads the project and shows the preview. Nothing is written until the user presses Import. */
	async importSource(source: Source): Promise<Plan | null> {
		if (this.busy) { new Notice('An import is already running.'); return null; }
		this.busy = true;
		const progress = source.size > 5 * 1024 * 1024 ? new Notice('Reading “' + source.name + '” (' + sizeLabel(source.size) + ')…', 0) : null;
		try {
			const project = await openProject(await source.open(), browserXml);
			const opts = this.options();
			const plan = await planImport(project, opts, (p) => !!this.app.vault.getAbstractFileByPath(normalizePath(p)));
			new PreviewModal(this, source, plan, opts).open();
			return plan;
		} catch (e) {
			if (e instanceof ProjectOpenError) new Notice('Could not import “' + source.name + '”. ' + e.message, 10000);
			else { console.error('Binderwise: import failed', e); new Notice('Could not import “' + source.name + '”: ' + ((e as Error).message || String(e)), 10000); }
			return null;
		} finally {
			progress?.hide();
			this.busy = false;
		}
	}

	/** Creates folders, notes, images and files. Never overwrites: taken names get a number. Returns the first note and the manuscript-order note. */
	async writePlan(plan: Plan): Promise<{ first: TFile | null; moc: TFile | null }> {
		const exists = (p: string) => !!this.app.vault.getAbstractFileByPath(normalizePath(p));
		const free = (p: string) => {
			if (!exists(p)) return p;
			const dot = p.lastIndexOf('.');
			const hasExt = dot > p.lastIndexOf('/');
			for (let i = 1; ; i++) { const c = hasExt ? p.slice(0, dot) + ' ' + i + p.slice(dot) : p + ' ' + i; if (!exists(c)) return c; }
		};
		let first: TFile | null = null;
		let moc: TFile | null = null;
		for (const e of plan.entries) {
			const path = normalizePath(e.path);
			if (e.kind === 'folder') { await this.ensureFolder(path); continue; }
			const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
			if (dir) await this.ensureFolder(dir);
			if (e.kind === 'file') { await this.app.vault.createBinary(free(path), toBuffer(e.data)); continue; }
			const target = free(path);
			let content = e.content;
			for (const img of e.images) {
				const ipath = await this.app.fileManager.getAvailablePathForAttachment(img.name, target);
				const idir = ipath.includes('/') ? ipath.slice(0, ipath.lastIndexOf('/')) : '';
				if (idir) await this.ensureFolder(idir);
				const file = await this.app.vault.createBinary(ipath, toBuffer(img.data));
				content = content.split(img.placeholder).join('!' + this.app.fileManager.generateMarkdownLink(file, target));
			}
			content = content.replace(/\uFDD0\d+\uFDD1/g, '');
			const note = await this.app.vault.create(target, content);
			if (!first && content.trim() && e.path !== plan.mocPath) first = note;
			if (plan.mocPath && e.path === plan.mocPath) moc = note;
		}
		return { first, moc };
	}

	private async ensureFolder(path: string) {
		let current = '';
		for (const part of normalizePath(path).split('/')) {
			current = current ? current + '/' + part : part;
			const existing = this.app.vault.getAbstractFileByPath(current);
			if (!existing) await this.app.vault.createFolder(current);
			else if (!(existing instanceof TFolder)) throw new Error('“' + current + '” is a file, so it can\'t be used as a folder.');
		}
	}

	async loadSettings() {
		const raw = ((await this.loadData()) ?? {}) as Partial<Settings>;
		this.settings = { ...DEFAULTS, ...raw, license: { ...EMPTY_LICENSE, ...(raw.license ?? {}) } };
		this.keyStore = selectKeyStore(this.app);
		this.settings.license.key = this.keyStore.load(this.settings.license.key);
	}

	async saveSettings() {
		await this.saveData({ ...this.settings, license: { ...this.settings.license, key: this.keyStore.keyForDataJson(this.settings.license.key) } });
	}
}

/** One settings row. The same rows feed getSettingDefinitions() (Obsidian 1.13+) and display() (older). */
interface Row { name: string; desc?: string; visible?: () => boolean; build?: (st: Setting) => unknown }
interface Section { heading?: string; rows: Row[] }

class BinderwiseSettingTab extends PluginSettingTab {
	private buyGate: BuyGate | null = null;
	private consent: ConsentState | null = null;
	private keyDraft = '';
	constructor(app: App, private plugin: BinderwisePlugin) { super(app, plugin); }

	hide(): void { this.buyGate = null; this.consent = null; }

	scrollToPro(): void {
		const root = this.containerEl as { querySelector?: (sel: string) => { scrollIntoView?: (opts?: ScrollIntoViewOptions) => void } | null };
		root.querySelector?.('.binderwise-pro-section')?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
	}

	private refresh(): void {
		if (requireApiVersion('1.13.0')) this.update();
		else this.renderLegacy();
	}

	private proRows(): Row[] {
		const lic = this.plugin.license;
		const pro = lic.isPro();
		const s = this.plugin.settings;
		const save = () => this.plugin.saveSettings();
		const rows: Row[] = [];
		const status = pro ? `Pro is active. Works offline for ${lic.graceDaysLeft()} more day${lic.graceDaysLeft() === 1 ? '' : 's'}.`
			: lic.state.status === 'invalid' ? 'Pro is locked: this key isn\'t active.' : 'You\'re on the free version. Text, folders, footnotes, images and research files import for free.';
		rows.push({ name: 'Status', desc: lic.state.message ? `${status} ${lic.state.message}` : status,
			// No region request at all while checkout is not ready.
			build: (st) => {
				st.setClass('binderwise-pro-section');
				if (!CHECKOUT_READY || pro) return;
				const gate = this.buyGate ?? (this.buyGate = new BuyGate(obsidianHttpGetJson));
				void gate.ensure(() => this.refresh());
			} });
		const tog = (name: string, desc: string, key: 'keepMetadata' | 'keepDocNotes' | 'keepComments' | 'keepLinks' | 'keepSnapshots'): Row => ({ name, desc, visible: () => pro,
			build: (st) => st.addToggle((t) => t.setValue(s[key]).onChange(async (v) => { s[key] = v; await save(); })) });
		rows.push(
			tog('Synopses and metadata', 'Synopsis, label, status, keywords, custom metadata, compile flag and dates become note properties.', 'keepMetadata'),
			tog('Document notes', 'Scrivener document notes are added at the end of each note in a callout.', 'keepDocNotes'),
			tog('Comments and annotations', 'Linked comments and inline annotations become CriticMarkup comments next to their text.', 'keepComments'),
			tog('Internal links', 'Scrivener document links become wikilinks to the imported notes. Off: plain text.', 'keepLinks'),
			tog('Snapshots', 'Each snapshot becomes a note in a Snapshots folder inside the project folder.', 'keepSnapshots'),
		);

		const gateState = () => this.buyGate?.current ?? 'unknown';
		if (!pro) {
			rows.push({
				name: 'Free vs Pro',
				build: (st) => {
					renderComparisonTable(st.infoEl, {
						proTitle: 'Binderwise Pro (US$12 once)',
						freeItems: [
							'Import Scrivener 3 & 2 projects in binder order',
							'Folders, formatting, footnotes & images',
							'Research folder & manuscript-order index note',
							'Desktop & mobile, works offline',
						],
						proItems: [
							'Synopses, labels, status & custom metadata as properties',
							'Document notes preserved in callouts',
							'Linked comments & inline annotations as CriticMarkup',
							'Internal Scrivener links as wikilinks & snapshots',
						],
					});
				},
			});
		}
		const buyRows: Row[] = [
			{ name: 'Binderwise Pro', desc: 'Keeps ' + PRO_SUMMARY + '. US$12 once. Not on sale yet.', visible: () => !pro && !CHECKOUT_READY },
			{ name: 'Checking region…', visible: () => CHECKOUT_READY && !pro && gateState() === 'unknown' },
			{ name: 'Binderwise Pro', desc: 'Couldn\'t check your region. Reopen settings later to try again.', visible: () => CHECKOUT_READY && !pro && gateState() === 'error' },
			{ name: 'Get Binderwise Pro', desc: 'Keeps ' + PRO_SUMMARY + '. US$12 once (plus tax), all future updates, 5 devices, 14-day refund; not sold in Japan.',
				visible: () => CHECKOUT_READY && !pro && gateState() === 'show',
				build: (st) => {
					st.infoEl.querySelectorAll('.iw-consent-block').forEach((e) => e.remove());
					const consent = this.consent = new ConsentState();
					const openUrl = (u: string) => { window.open(u); };
					const { block } = buildConsentBlock(st.infoEl, consent, () => openCheckoutIfConsented(consent, CHECKOUT_URL, (u) => {
						if (!CHECKOUT_READY) { new Notice('Binderwise Pro is not on sale yet.'); return; }
						openUrl(u);
					}), openUrl);
					const bundleRow = appendBundleButton(st.infoEl, openUrl);
					return () => { block.remove(); bundleRow.remove(); };
				} },
		];
		const keyFirst = !!lic.state.key;
		if (!keyFirst) rows.push(...buyRows);
		// Bundle entry in the Pro upgrade area, for free users only (no popup).
		rows.push(bundleRow(() => !pro));
		rows.push({ name: 'This device', visible: () => !!lic.state.key, desc: `Device code ${this.plugin.deviceCode}. In the Polar customer portal this device is listed as "${this.plugin.deviceLabel}".` });
		this.keyDraft = lic.state.key;
		rows.push({ name: 'License key',
			desc: (this.plugin.keyStore.kind === 'keychain' ? 'Kept in Obsidian Keychain, not in your vault. '
				: 'Your Obsidian version has no Keychain, so the key is kept in plain text in this plugin\'s data.json. Update Obsidian to 1.11.4 or later to keep it in Keychain. ')
				+ 'Sent only to Polar (api.polar.sh) when you press Activate, then at most once a day.',
			build: (st) => st
				.addText((t) => { t.inputEl.type = 'password'; t.setPlaceholder('License key').setValue(this.keyDraft).onChange((v) => { this.keyDraft = v.trim(); }); })
				.addButton((b) => b.setButtonText('Activate').setCta().onClick(async () => {
					if (!this.keyDraft) { new Notice('Paste your license key first.'); return; }
					b.setDisabled(true);
					try {
						await lic.activate(this.keyDraft, this.plugin.deviceLabel);
						if (lic.isPro()) new Notice('Binderwise Pro activated! All Pro features are now unlocked.');
						else new Notice(`Couldn't activate license key: ${lic.state.message || 'Please check the key and try again.'}`, 8000);
					} finally {
						b.setDisabled(false);
						this.refresh();
					}
				}))
				.addButton((b) => b.setButtonText('Remove').onClick(async () => { await lic.clear(); new Notice('License key removed.'); this.refresh(); })) });
		if (pro || lic.state.status === 'invalid' || (lic.state.key && lic.state.message)) {
			rows.push({
				name: 'License status',
				build: (st) => {
					renderLicenseFeedback(st.infoEl, {
						isPro: pro,
						status: lic.state.status,
						message: lic.state.message ?? '',
						graceDaysLeft: lic.graceDaysLeft(),
						hasKey: !!lic.state.key,
					});
				},
			});
		}
		if (keyFirst) rows.push(...buyRows);
		return rows;
	}

	private sections(): Section[] {
		const s = this.plugin.settings;
		const save = () => this.plugin.saveSettings();
		const general: Row[] = [
			{ name: 'Import a Scrivener project', desc: 'Choose a zip backup of a project, a .scriv folder (desktop), or a zip already in your vault.',
				build: (st) => st.addButton((b) => b.setButtonText('Import…').onClick(() => this.plugin.openPicker())) },
			{ name: 'Folder for imported projects', desc: 'Each project gets its own folder inside this one. Leave empty to use the vault root.',
				build: (st) => st.addText((t) => t.setPlaceholder('Vault root').setValue(s.folder).onChange(async (v) => { s.folder = v.trim(); await save(); })) },
			{ name: 'Number notes in binder order', desc: 'Adds 01, 02… in front of names so the file list keeps Scrivener\'s order.',
				build: (st) => st.addToggle((t) => t.setValue(s.numberPrefix).onChange(async (v) => { s.numberPrefix = v; await save(); })) },
			{ name: 'Import the Research folder', desc: 'Text, PDFs and images from Research. Off: only the manuscript and your other folders.',
				build: (st) => st.addToggle((t) => t.setValue(s.includeResearch).onChange(async (v) => { s.includeResearch = v; await save(); })) },
			{ name: 'Import the Trash folder',
				build: (st) => st.addToggle((t) => t.setValue(s.includeTrash).onChange(async (v) => { s.includeTrash = v; await save(); })) },
			{ name: 'Keep underline', desc: 'Underlined text is wrapped in <u>…</u>, which Obsidian shows as underline.',
				build: (st) => st.addToggle((t) => t.setValue(s.underline).onChange(async (v) => { s.underline = v; await save(); })) },
			{ name: 'Previous and next scene links', desc: 'Adds Previous, Manuscript order and Next links at the end of each Draft note, in binder order.',
				build: (st) => st.addToggle((t) => t.setValue(s.sceneNav).onChange(async (v) => { s.sceneNav = v; await save(); })) },
			{ name: 'Word count on each note', desc: 'Adds a word_count property so you can sort and total scenes in the vault.',
				build: (st) => st.addToggle((t) => t.setValue(s.wordCount).onChange(async (v) => { s.wordCount = v; await save(); })) },
			{ name: 'Open the manuscript-order note after import',
				build: (st) => st.addToggle((t) => t.setValue(s.openMocAfter).onChange(async (v) => { s.openMocAfter = v; await save(); })) },
			{ name: 'Open the first note after import', desc: 'Used when the manuscript-order note is not opened.',
				build: (st) => st.addToggle((t) => t.setValue(s.openAfter).onChange(async (v) => { s.openAfter = v; await save(); })) },
		];
		const more: Row[] = MORE_PLUGINS.map((p) => ({
			name: p.name, desc: p.desc,
			build: (st: Setting) => st.addButton((b) => b.setButtonText('View').onClick(() => { window.open(`obsidian://show-plugin?id=${p.id}`); })),
		}));
		more.push(bundleRow());
		return [{ rows: general }, { heading: 'Pro', rows: this.proRows() }, { heading: 'More from FormChime', rows: more }];
	}

	private static fill(st: Setting, r: Row): void | (() => void) {
		st.setName(r.name);
		if (r.desc) st.setDesc(r.desc);
		const cleanup = r.build?.(st);
		return typeof cleanup === 'function' ? cleanup as () => void : undefined;
	}

	/** Obsidian 1.13+: declarative settings, also indexed by the settings search. */
	getSettingDefinitions(): SettingDefinitionItem[] {
		return this.sections().map((sec): SettingDefinitionGroup => ({
			type: 'group',
			heading: sec.heading,
			items: sec.rows.map((r) => ({ name: r.name, desc: r.desc, visible: r.visible, render: (st: Setting) => BinderwiseSettingTab.fill(st, r) })),
		}));
	}

	/** Obsidian 1.5.7–1.12 only. 1.13+ renders getSettingDefinitions() and never calls this. */
	display(): void { this.renderLegacy(); }

	private renderLegacy(): void {
		const { containerEl: el } = this;
		el.empty();
		el.addClass('binderwise-settings');
		for (const sec of this.sections()) {
			if (sec.heading) new Setting(el).setName(sec.heading).setHeading();
			for (const r of sec.rows) if (!r.visible || r.visible()) BinderwiseSettingTab.fill(new Setting(el), r);
		}
	}
}
