import { unzipSync, Unzipped } from 'fflate';

/** Why a file could not be opened as a .docx. Shown to the user, so plain words. */
export class DocxOpenError extends Error {}

const MAX_TOTAL_BYTES = 300 * 1024 * 1024; // uncompressed, guards against zip bombs
const MAX_ENTRIES = 60000;

export function sniff(bytes: Uint8Array): 'zip' | 'ole' | 'other' {
	if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip';
	if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return 'ole';
	return 'other';
}

/** Unzips only the parts a filter accepts, with size limits. */
export function openZip(bytes: Uint8Array, want: (name: string) => boolean): Unzipped {
	const kind = sniff(bytes);
	if (kind === 'ole') {
		throw new DocxOpenError('This looks like an old .doc file or a password-protected document. Open it in Word or LibreOffice, save it as .docx without a password, and import that file.');
	}
	if (kind !== 'zip') throw new DocxOpenError('This file is not a .docx document.');
	let total = 0;
	let count = 0;
	try {
		return unzipSync(bytes, {
			filter: (f) => {
				count++;
				if (count > MAX_ENTRIES) throw new DocxOpenError('This file has too many parts to be a normal .docx document.');
				if (!want(f.name)) return false;
				total += f.originalSize;
				if (total > MAX_TOTAL_BYTES) throw new DocxOpenError('This document is larger than 300 MB when unpacked, so it was not imported.');
				return true;
			},
		});
	} catch (e) {
		if (e instanceof DocxOpenError) throw e;
		throw new DocxOpenError('This .docx file is damaged and could not be unpacked.');
	}
}

export function decodeUtf8(bytes: Uint8Array): string {
	return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
}
