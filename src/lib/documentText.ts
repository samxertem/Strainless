// The text of a file, laid out line by line with tabs between table cells, for the
// readers that recognise syllabi, calendars, homework and lecture slides.

import JSZip from 'jszip';
import { extensionOf } from './files';
import { calendarLines, pageLines, type Piece } from './pdfLayout';

export interface DocumentText {
  /** Lines of each page or slide. */
  pages: string[];
  /** The same with table rows paired for "event | date" tables. */
  calendar: string;
}

/** Enough for a syllabus or a yearly calendar; a textbook is recognised by its first pages. */
const MAX_PAGES = 15;

const decode = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([\da-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');

/** Word's document.xml as lines; the cells of a table row are separated by tabs. */
export function docxLines(xml: string): string[] {
  const lines: string[] = [];
  let line = '';
  let row: string[] | null = null;
  let cell = '';
  let depth = 0; // tables inside table cells are read as plain text of the outer cell
  let skip = 0;
  for (const m of xml.matchAll(/<(\/?)w:(tbl|tr|tc|p|t|tab|br|cr|del|instrText)\b([^>]*?)(\/?)>|([^<]+)/g)) {
    const [, close, tag, , selfClosing, text] = m;
    if (text !== undefined) continue;
    if (tag === 'del' || tag === 'instrText') { if (!selfClosing) skip += close ? -1 : 1; continue; }
    if (skip) continue;
    if (tag === 't' && !close && !selfClosing) {
      const from = m.index + m[0].length;
      line += decode(xml.slice(from, xml.indexOf('</w:t>', from)));
    } else if (tag === 'tab' && !close) line += row ? ' ' : '\t';
    else if ((tag === 'br' || tag === 'cr') && !close) line += row ? ' ' : '\n';
    else if (tag === 'tbl') depth += close ? -1 : 1;
    else if (tag === 'tr' && depth === 1) {
      if (!close) row = [];
      else if (row) { lines.push(row.join('\t')); row = null; }
    } else if (tag === 'tc' && depth === 1) {
      if (!close) cell = '';
      else row?.push(cell.replace(/\s+/g, ' ').trim());
    } else if (tag === 'p' && (close || selfClosing)) {
      if (row) cell += ` ${line}`;
      else lines.push(...line.split('\n'));
      line = '';
    }
  }
  return lines.map((l) => l.trimEnd()).filter((l) => l.trim());
}

export async function readDocxText(data: ArrayBuffer): Promise<string[]> {
  const zip = await JSZip.loadAsync(data);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('not a Word document');
  return [docxLines(xml).join('\n')];
}

async function pdfPieces(data: ArrayBuffer): Promise<Piece[][]> {
  const { pdfjs, PDF_ASSETS } = await import('./pdfjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(data), ...PDF_ASSETS });
  try {
    const doc = await task.promise;
    const pages: Piece[][] = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pages.push(content.items.flatMap((i) => ('str' in i && i.str.trim()
        ? [{ text: i.str, x: i.transform[4] as number, y: i.transform[5] as number, width: i.width, height: i.height || 10 }] : [])));
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

/** Null when the kind of file has no text to read (photos, archives, old .doc files). */
export async function readDocument(name: string, data: ArrayBuffer): Promise<DocumentText | null> {
  const plain = (pages: string[]): DocumentText => ({ pages, calendar: pages.join('\n') });
  switch (extensionOf(name)) {
    case 'pdf': {
      const pages = await pdfPieces(data);
      return { pages: pages.map((p) => pageLines(p).join('\n')), calendar: pages.map((p) => calendarLines(p).join('\n')).join('\n') };
    }
    case 'docx': return plain(await readDocxText(data));
    case 'pptx': return plain((await (await import('./pptx')).readPptxText(data)).slice(0, MAX_PAGES));
    case 'txt': case 'md': case 'csv': return plain([new TextDecoder().decode(data).slice(0, 200_000)]);
    default: return null;
  }
}
