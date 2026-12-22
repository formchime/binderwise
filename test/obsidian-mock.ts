/* Minimal stand-in for the `obsidian` module, enough to drive BinderwisePlugin.writePlan, the preview and the commands in Node. */
export class TAbstractFile { path = ''; name = ''; parent: TFolder | null = null; }
export class TFile extends TAbstractFile {
	basename = ''; extension = ''; stat = { mtime: 0, ctime: 0, size: 0 };
	data: string | ArrayBuffer = '';
}
export class TFolder extends TAbstractFile { children: TAbstractFile[] = []; }
const split = (p: string) => { const n = p.split('/').pop() ?? p; const i = n.lastIndexOf('.'); return { name: n, base: i > 0 ? n.slice(0, i) : n, ext: i > 0 ? n.slice(i + 1) : '' }; };
export class Vault {
	files = new Map<string, TAbstractFile>();
	getAbstractFileByPath(p: string) { return this.files.get(p) ?? null; }
	getFiles() { return [...this.files.values()].filter((f): f is TFile => f instanceof TFile); }
	private add(p: string, data: string | ArrayBuffer) {
		if (this.files.has(p)) throw new Error(`File already exists: ${p}`);
		const f = new TFile(); const s = split(p);
		f.path = p; f.name = s.name; f.basename = s.base; f.extension = s.ext; f.data = data; this.files.set(p, f); return f;
	}
	async create(p: string, data: string) { return this.add(p, data); }
	async createBinary(p: string, data: ArrayBuffer) { return this.add(p, data); }
	async createFolder(p: string) { const f = new TFolder(); f.path = p; f.name = split(p).name; this.files.set(p, f); }
	async readBinary(f: TFile) { return f.data as ArrayBuffer; }
}
export class FileManager {
	constructor(private vault: Vault) {}
	async getAvailablePathForAttachment(name: string) {
		const s = split(name); let p = `attachments/${name}`; let i = 1;
		while (this.vault.files.has(p)) p = `attachments/${s.base} ${i++}.${s.ext}`;
		return p;
	}
	generateMarkdownLink(f: TFile, _src: string, _sub?: string, alias?: string) { return alias ? `[[${f.name}|${alias}]]` : `[[${f.name}]]`; }
}
export class App {
	vault = new Vault();
	fileManager = new FileManager(this.vault);
	setting: { open: () => void; openTabById: (id: string) => void } | null = null;
	openedFiles: TFile[] = [];
	workspace = {
		on: () => ({}),
		onLayoutReady: () => {},
		getActiveFile: () => null as TFile | null,
		getLeaf: () => ({ openFile: async (f: TFile) => { this.openedFiles.push(f); } }),
	};
}
export class Plugin {
	commands: Array<{ id: string; name: string }> = [];
	data: unknown = null;
	constructor(public app: App, public manifest: unknown) {}
	addRibbonIcon() { return {}; }
	addCommand(c: { id: string; name: string }) { this.commands.push(c); return c; }
	registerEvent() {}
	addSettingTab() {}
	async loadData() { return this.data; }
	async saveData(d: unknown) { this.data = d; }
}
export const notices: string[] = [];
export const noticeTimeouts: Array<number | undefined> = [];
export const noticeButtons: Array<{ text: string; click: () => void }> = [];
/** Enough of Obsidian's HTMLElement helpers to render the preview modal and settings rows in Node. */
export class MockEl {
	textContent = '';
	checked = false;
	attrs: Record<string, string> = {};
	children: MockEl[] = [];
	parentElement: MockEl | null = null;
	style: { display?: string } = {};
	hidden = false;
	private classes = new Set<string>();
	private listeners: Record<string, Array<(ev: { preventDefault: () => void; stopPropagation: () => void }) => void>> = {};
	constructor(public tag: string) {}
	addClass(c: string): this { for (const p of c.split(/\s+/)) if (p) this.classes.add(p); return this; }
	removeClass(c: string): this { this.classes.delete(c); return this; }
	hasClass(c: string): boolean { return this.classes.has(c); }
	setAttr(k: string, v: string): this { this.attrs[k] = v; return this; }
	removeAttribute(k: string): void { delete this.attrs[k]; }
	appendText(t: string): void { this.textContent += t; }
	empty(): void { this.textContent = ''; this.children = []; }
	setText(t: string): this { this.textContent = t; return this; }
	addEventListener(ev: string, fn: (e: { preventDefault: () => void; stopPropagation: () => void }) => void): void {
		(this.listeners[ev] ??= []).push(fn);
	}
	async emit(ev: string): Promise<void> {
		const event = { preventDefault() {}, stopPropagation() {} };
		for (const fn of this.listeners[ev] ?? []) await fn(event);
	}
	click(): Promise<void> { return this.emit('click'); }
	focus(): void { focusedEl = this; }
	appendChild(child: MockEl): MockEl {
		child.detach();
		child.parentElement = this;
		this.children.push(child);
		return child;
	}
	detach(): void {
		const parent = this.parentElement;
		if (!parent) return;
		parent.children = parent.children.filter((c) => c !== this);
		this.parentElement = null;
	}
	remove(): void { this.detach(); }
	createEl(tag: string, o?: { cls?: string; text?: string; type?: string; attr?: Record<string, string> }): MockEl {
		const el = new MockEl(tag);
		el.parentElement = this;
		this.children.push(el);
		if (o?.cls) el.addClass(o.cls);
		if (o?.text) el.textContent = o.text;
		if (o?.type) el.attrs.type = o.type;
		if (o?.attr) Object.assign(el.attrs, o.attr);
		return el;
	}
	createDiv(o?: { cls?: string; text?: string; attr?: Record<string, string> }): MockEl { return this.createEl('div', o); }
	createSpan(o?: { cls?: string; text?: string }): MockEl { return this.createEl('span', o); }
	querySelectorAll(sel: string): MockEl[] {
		const want = sel.startsWith('.') ? sel.slice(1) : sel;
		const out: MockEl[] = [];
		const walk = (n: MockEl) => {
			const match = sel.startsWith('.') ? n.hasClass(want) : n.tag === want;
			if (match) out.push(n);
			for (const c of n.children) walk(c);
		};
		for (const c of this.children) walk(c);
		return out;
	}
	querySelector(sel: string): MockEl | null { return this.querySelectorAll(sel)[0] ?? null; }
}
export let focusedEl: MockEl | null = null;

/** DocumentFragment stand-in. Obsidian's createFragment() has createEl, createDiv and appendText. */
export function createFragment(): MockEl { return new MockEl('fragment'); }

function noticeText(el: MockEl): string {
	let text = el.tag === 'button' ? '' : el.textContent;
	for (const child of el.children) text += noticeText(child);
	return text;
}
function collectButtons(el: MockEl, out: Array<{ text: string; click: () => void }>): void {
	if (el.tag === 'button' && el.textContent) out.push({ text: el.textContent, click: () => { void el.click(); } });
	for (const child of el.children) collectButtons(child, out);
}
export class Notice {
	constructor(m: string | MockEl, timeout?: number) {
		noticeTimeouts.push(timeout);
		if (typeof m === 'string') { notices.push(m); return; }
		notices.push(noticeText(m));
		collectButtons(m, noticeButtons);
	}
	setMessage(m: string) { notices.push(m); return this; }
	hide() {}
}

/* Obsidian's Modal has read-only `doc` and `scope`-style members; a subclass field with the same name throws in the real app (found in 0.1.0 QA). */
export const openedModals: Modal[] = [];
export class Modal {
	contentEl = new MockEl('div');
	title = '';
	get doc() { return {}; }
	constructor(public app: App) {}
	open(): void { openedModals.push(this); this.onOpen(); }
	close(): void { this.onClose(); }
	onOpen(): void {}
	onClose(): void {}
	setTitle(t: string) { this.title = t; return this; }
}
export class FuzzySuggestModal<T> extends Modal { setPlaceholder() {} setInstructions() {} renderSuggestion(_m: T, _e: unknown) {} }
export class PluginSettingTab { containerEl = new MockEl('div'); constructor(public app: App, public plugin: unknown) {} update() {} }
export class Setting {
	settingEl: MockEl;
	infoEl: MockEl;
	nameEl: MockEl;
	descEl: MockEl;
	controlEl: MockEl;
	constructor(parent: MockEl) {
		this.settingEl = parent.createDiv({ cls: 'setting-item' });
		this.infoEl = this.settingEl.createDiv({ cls: 'setting-item-info' });
		this.nameEl = this.infoEl.createDiv({ cls: 'setting-item-name' });
		this.descEl = this.infoEl.createDiv({ cls: 'setting-item-description' });
		this.controlEl = this.settingEl.createDiv({ cls: 'setting-item-control' });
	}
	setName(n: string): this { this.nameEl.textContent = n; return this; }
	setDesc(d: string): this { this.descEl.empty(); this.descEl.appendText(d); return this; }
	setHeading(): this { this.settingEl.addClass('setting-item-heading'); return this; }
	setClass(c: string): this { this.settingEl.addClass(c); return this; }
	addText(cb: (t: { inputEl: { type: string }; setValue: (v: string) => unknown; onChange: (fn: (v: string) => void) => unknown; setPlaceholder: (p: string) => unknown }) => void): this {
		const api = {
			inputEl: { type: '' },
			setValue(_v: string) { return api; },
			onChange(_fn: (v: string) => void) { return api; },
			setPlaceholder(_p: string) { return api; },
		};
		cb(api);
		return this;
	}
	addToggle(cb: (t: { setValue: (v: boolean) => unknown; onChange: (fn: (v: boolean) => void) => unknown }) => void): this {
		const api = { setValue(_v: boolean) { return api; }, onChange(_fn: (v: boolean) => void) { return api; } };
		cb(api);
		return this;
	}
	addButton(cb: (b: { setButtonText: (t: string) => unknown; setCta: () => unknown; onClick: (fn: () => void) => unknown; setDisabled: (d: boolean) => unknown }) => void): this {
		const btn = this.controlEl.createEl('button');
		const api = {
			setButtonText(t: string) { btn.textContent = t; return api; },
			setCta() { btn.addClass('mod-cta'); return api; },
			setDisabled(_d: boolean) { return api; },
			onClick(fn: () => void) { btn.addEventListener('click', fn); return api; },
		};
		cb(api);
		return this;
	}
}
export class ButtonComponent {}
export class Menu {}
export const Platform = { isMobile: false, isDesktop: true, isMacOS: false, isWin: false, isLinux: true, isIosApp: false, isAndroidApp: false };
export function normalizePath(p: string) { return p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '') || '/'; }
export async function requestUrl() { throw new Error('network is not allowed in tests'); }
export function requireApiVersion() { return true; }
export type FuzzyMatch<T> = { item: T };
export type SettingDefinitionGroup = unknown;
export type SettingDefinitionItem = unknown;
