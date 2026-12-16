/* Minimal stand-in for the `obsidian` module, enough to drive ImportwisePlugin.writeNote and the commands in Node. */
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
export class App { vault = new Vault(); fileManager = new FileManager(this.vault); workspace = { on: () => ({}), onLayoutReady: () => {}, getActiveFile: () => null, getLeaf: () => ({ openFile: async () => {} }) }; }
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
export class Notice { constructor(m: string) { notices.push(m); } setMessage(m: string) { notices.push(m); return this; } hide() {} }
/* Obsidian's Modal has read-only `doc` and `scope`-style members; a subclass field with the same name throws in the real app (found in 0.1.0 QA). */
export class Modal { contentEl = {}; get doc() { return {}; } constructor(public app: App) {} open() {} close() {} setTitle(_t: string) { return this; } }
export class FuzzySuggestModal<T> extends Modal { setPlaceholder() {} setInstructions() {} renderSuggestion(_m: T, _e: unknown) {} }
export class PluginSettingTab { containerEl = {}; constructor(public app: App, public plugin: unknown) {} update() {} }
export class Setting {}
export class ButtonComponent {}
export class Menu {}
export const Platform = { isMobile: false, isDesktop: true, isMacOS: false, isWin: false, isLinux: true, isIosApp: false, isAndroidApp: false };
export function normalizePath(p: string) { return p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '') || '/'; }
export async function requestUrl() { throw new Error('network is not allowed in tests'); }
export function requireApiVersion() { return true; }
export type FuzzyMatch<T> = { item: T };
export type SettingDefinitionGroup = unknown;
export type SettingDefinitionItem = unknown;
