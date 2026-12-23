/**
 * Post-import Pro line: when a free import left out synopses, metadata,
 * document notes, comments, internal links or snapshots.
 * At most once per Obsidian session, never when Pro is on,
 * and never again after "Don't show again" (stored as importOfferDismissed in data.json).
 * Nothing is sent anywhere.
 */

export const SEE_PRO_LABEL = 'See Binderwise Pro';
export const DONT_SHOW_AGAIN_LABEL = "Don't show again";
/** Shown in the preview when See Binderwise Pro is clicked. The preview stays open so Import still writes the project. */
export const PREVIEW_FINISH_FIRST = 'Finish this import first, then open Settings → Binderwise to unlock Pro.';
export const CROSS_PLUGIN_BEFORE = 'Moving other files? ';
export const CROSS_PLUGIN_IMPORTWISE = 'Importwise';
export const CROSS_PLUGIN_MID = ' imports Word/Google Docs, ';
export const CROSS_PLUGIN_PASSAGEWISE = 'Passagewise';
export const CROSS_PLUGIN_AFTER = ' imports Kindle/Kobo highlights';
export const IMPORTWISE_PLUGIN_URL = 'obsidian://show-plugin?id=importwise';
export const CROSS_PLUGIN_MID2 = ', ';
export const CROSS_PLUGIN_SHEETWISE = 'Sheetwise';
export const CROSS_PLUGIN_AFTER2 = ' imports Excel/CSV.';
export const PASSAGEWISE_PLUGIN_URL = 'obsidian://show-plugin?id=passagewise';
export const SHEETWISE_PLUGIN_URL = 'obsidian://show-plugin?id=sheetwise';

export interface ImportOfferInput {
	isPro: boolean;
	dismissed: boolean;
	/** Already shown this session. */
	shownThisSession: boolean;
	/** Count phrases from summarize().proLines. Empty when there is nothing Pro would keep. */
	proLines: readonly string[];
}

function listJoin(items: readonly string[]): string {
	return items.length <= 1 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

/** The sentence to show, or null. */
export function importOfferText(i: ImportOfferInput): string | null {
	if (i.isPro || i.dismissed || i.shownThisSession || i.proLines.length === 0) return null;
	return 'This project had ' + listJoin(i.proLines) + ' that Binderwise Pro keeps.';
}

/** Cross-plugin line: free users only, and only next to a Pro prompt. */
export function crossPluginVisible(isPro: boolean, proPromptShown: boolean): boolean {
	return !isPro && proPromptShown;
}

interface OfferParent {
	createDiv(o?: { cls?: string; text?: string }): OfferParent;
	createSpan(o?: { cls?: string; text?: string }): OfferParent;
	createEl(tag: 'button' | 'a' | 'p', o?: { cls?: string; text?: string; attr?: Record<string, string> }): OfferParent;
	addEventListener(type: 'click', l: (ev: { preventDefault: () => void }) => void): void;
}

/** Appends the line and its two buttons to the import notice fragment. Styling lives in styles.css. */
export function renderImportOffer<T extends OfferParent>(parent: T, text: string, actions: { open: () => void; dismiss: () => void }): T {
	const box = parent.createDiv({ cls: 'binderwise-notice-pro' }) as T;
	box.createDiv({ cls: 'binderwise-notice-text', text });
	const row = box.createDiv({ cls: 'binderwise-notice-actions' }) as T;
	row.createEl('button', { cls: 'mod-cta', text: SEE_PRO_LABEL, attr: { type: 'button' } }).addEventListener('click', () => actions.open());
	row.createEl('button', { text: DONT_SHOW_AGAIN_LABEL, attr: { type: 'button' } }).addEventListener('click', () => actions.dismiss());
	return box;
}

/** One plain-text line with three in-app plugin links (Importwise, Passagewise, Sheetwise). No network and no tracking. */
export function renderCrossPluginLine<T extends OfferParent>(parent: T, openUrl: (url: string) => void): T {
	const line = parent.createEl('p', { cls: 'binderwise-cross-plugin' }) as T;
	line.createSpan({ text: CROSS_PLUGIN_BEFORE });
	const importwise = line.createEl('a', { text: CROSS_PLUGIN_IMPORTWISE, attr: { href: IMPORTWISE_PLUGIN_URL } });
	importwise.addEventListener('click', (ev) => { ev.preventDefault(); openUrl(IMPORTWISE_PLUGIN_URL); });
	line.createSpan({ text: CROSS_PLUGIN_MID });
	const passagewise = line.createEl('a', { text: CROSS_PLUGIN_PASSAGEWISE, attr: { href: PASSAGEWISE_PLUGIN_URL } });
	passagewise.addEventListener('click', (ev) => { ev.preventDefault(); openUrl(PASSAGEWISE_PLUGIN_URL); });
	line.createSpan({ text: CROSS_PLUGIN_AFTER });
	line.createSpan({ text: CROSS_PLUGIN_MID2 });
	const sheetwise = line.createEl('a', { text: CROSS_PLUGIN_SHEETWISE, attr: { href: SHEETWISE_PLUGIN_URL } });
	sheetwise.addEventListener('click', (ev) => { ev.preventDefault(); openUrl(SHEETWISE_PLUGIN_URL); });
	line.createSpan({ text: CROSS_PLUGIN_AFTER2 });
	return line;
}
