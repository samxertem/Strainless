// Search inside pictures. Photos, and PDF pages that are only a picture (scans), are read one
// at a time in the background and join the text of the other files in the search index.
//
// How far a file got is kept in file_text_status under 'scan:<file_ref>': the next page to
// read, or -1 when there is nothing left. Closing the app in the middle of a book loses nothing.

import { db } from './db';
import type { PendingFile } from './fileText';
import { readFile } from './files';
import { loadReader, readPhoto } from './photoText';
import type { Word } from './photoWords';

export const SCAN = 'scan:';
export const DONE = -1;
/** Beyond this a file would need too much memory just to look at it. */
const LARGEST = 150 * 1024 * 1024;

/** Pages without any text of their own that weren't looked at yet. */
export const pagesToScan = (pages: number, withText: Iterable<number>, next: number): number[] => {
  const have = new Set(withText);
  return Array.from({ length: Math.max(0, pages - next) }, (_, i) => next + i).filter((p) => !have.has(p));
};

/** What is worth finding again. Drawings and handwriting come out as unsure scraps, which would only clutter search. */
export function searchable(words: Pick<Word, 'text' | 'confidence'>[]): string {
  const sure = words.filter((w) => w.confidence >= 60 && /[\p{L}\p{N}]/u.test(w.text));
  return sure.some((w) => /\p{L}{3}/u.test(w.text)) ? sure.map((w) => w.text.replace(/^Ou(?=[aeiı])/, 'Qu')).join(' ') : ''; // a capital Q reads as O
}

export interface ScanFile extends PendingFile {
  size: number;
  /** Pages the file has; null for a photo. */
  pages: number | null;
  next: number;
}

const save = async (ref: string, page: number, text: string, next: number) => {
  const d = await db();
  await d.execute('DELETE FROM file_text WHERE file_ref = $1 AND location = $2', [ref, page]);
  if (text) await d.execute('INSERT INTO file_text (file_ref, location, body) VALUES ($1, $2, $3)', [ref, page, text]);
  await mark(ref, next);
};
const mark = async (ref: string, next: number) =>
  (await db()).execute('INSERT OR REPLACE INTO file_text_status (file_ref, pages) VALUES ($1, $2)', [SCAN + ref, next]);

/** Rests as long as it worked, so the computer stays quiet and a phone stays cool. */
async function gently<T>(work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await work();
  await new Promise((r) => setTimeout(r, Math.min(5000, Math.max(200, performance.now() - start))));
  return result;
}

/** Reads what is left of one file. Stops between two pages when `stop` says so; returns whether it finished. */
export async function scanFile(f: ScanFile, stop: () => boolean): Promise<boolean> {
  await loadReader(); // fails here, before the file is blamed for it
  const d = await db();
  try {
    if (f.size > LARGEST) {
      await mark(f.ref, DONE);
      return true;
    }
    if (f.pages === null) {
      const words = await gently(async () => readPhoto(await readFile(f.area, f.owner_id, f.stored_name), false));
      await save(f.ref, 0, searchable(words), DONE);
      return true;
    }
    const rows = await d.select<{ location: number }[]>('SELECT location FROM file_text WHERE file_ref = $1', [f.ref]);
    const todo = pagesToScan(f.pages, rows.map((r) => r.location), f.next);
    if (todo.length) {
      const pdf = await (await import('./pdfjs')).openPdfPictures(await readFile(f.area, f.owner_id, f.stored_name));
      try {
        for (const page of todo) {
          if (stop()) return false;
          await gently(async () => {
            const picture = await pdf.picture(page);
            await save(f.ref, page, picture ? searchable(await readPhoto(picture, false)) : '', page + 1);
          });
        }
      } finally {
        await pdf.close();
      }
    }
  } catch (e) {
    console.warn(`could not read the pictures in ${f.original_name}`, e);
  }
  await mark(f.ref, DONE);
  return true;
}
