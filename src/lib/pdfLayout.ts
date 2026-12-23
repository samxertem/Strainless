// Turns the loose pieces of text in a PDF back into lines and tables, using where each
// piece sits on the page. A PDF has no idea of rows or cells, only of text at positions.

export interface Piece {
  text: string;
  x: number;
  y: number; // grows upwards, as in the PDF
  width: number;
  height: number;
}

interface Fragment extends Piece {
  right: number;
}

const near = (a: number, b: number, by: number) => Math.abs(a - b) <= by;
// Some fonts map letters to control characters; dropping them keeps the rest of the word.
const tidy = (text: string) => text.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\s\u00a0]+/g, ' ').trim();

/** Pieces grouped into lines, top to bottom; pieces that touch are joined into one fragment. */
function fragmentsByLine(pieces: Piece[]): Fragment[][] {
  const clean = pieces.filter((p) => tidy(p.text)).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Piece[][] = [];
  for (const p of clean) {
    const line = lines.at(-1);
    if (line && near(line[0].y, p.y, Math.max(2, p.height * 0.35))) line.push(p);
    else lines.push([p]);
  }

  // An x where several lines start something is a column, even if the text before it nearly touches.
  const starts = new Map<number, number>();
  for (const p of clean) starts.set(Math.round(p.x), (starts.get(Math.round(p.x)) ?? 0) + 1);
  const isColumn = (x: number) => [-1, 0, 1].reduce((n, d) => n + (starts.get(Math.round(x) + d) ?? 0), 0) >= 3;

  return lines.map((line) => {
    const out: Fragment[] = [];
    for (const p of line.sort((a, b) => a.x - b.x)) {
      const last = out.at(-1);
      const gap = last ? p.x - last.right : 0;
      if (last && gap < p.height * 1.1 && !(gap > p.height * 0.15 && isColumn(p.x))) {
        last.text += (gap > p.height * 0.15 ? ' ' : '') + p.text;
        last.right = p.x + p.width;
      } else out.push({ ...p, right: p.x + p.width });
    }
    return out.map((f) => ({ ...f, text: tidy(f.text) })).filter((f) => f.text);
  }).filter((line) => line.length > 0);
}

/**
 * A page as text: one line per line, a tab between table cells. A wrapped line inside a table
 * starts with one tab for every column it skips, so it can be joined to the right cell.
 */
export function pageLines(pieces: Piece[]): string[] {
  let columns: number[] = [];
  return fragmentsByLine(pieces).map((line) => {
    const skipped = columns.findIndex((x) => near(x, line[0].x, 2));
    if (skipped <= 0) columns = line.length > 1 ? line.map((f) => f.x) : skipped === 0 ? columns : [];
    return '\t'.repeat(Math.max(0, skipped)) + line.map((f) => f.text).join('\t');
  });
}

const STARTS_WITH_DATE = /^\(?\d{1,2}(\s*[-–./]\s*\d{1,2})*\s*[-–./]?\s*(\p{L}{3,}|\d{4})/u;
const FULL_DATE = /\d{1,2}[\s./-]+(\p{L}{3,}|\d{1,2})[\s./-]+\d{4}/u;

/** Lines of one column that belong to the same cell: their spacing is that of wrapped text, not of rows. */
function cells(fragments: Fragment[]): Fragment[][] {
  const out: Fragment[][] = [];
  for (const f of fragments) {
    const last = out.at(-1)?.at(-1);
    if (last && last.y - f.y <= Math.max(last.height, f.height) * 1.75) out.at(-1)!.push(f);
    else out.push([f]);
  }
  return out;
}

const middle = (cell: Fragment[]) => (cell[0].y + cell.at(-1)!.y) / 2;
const joined = (cell: Fragment[]) => cell.map((f) => f.text).join(' ');

/**
 * A page of a two-column "event | date" table as lines of "event<tab>date". Cells may wrap and may
 * be centred in their row, so the two halves of a row often share no line at all; they are paired
 * by where their middles are. Text across both columns (headings, footnotes) stays a line of its own.
 */
export function calendarLines(pieces: Piece[]): string[] {
  const lines = fragmentsByLine(pieces);
  const all = lines.flat();
  const dates = all.filter((f) => STARTS_WITH_DATE.test(f.text));
  if (dates.length < 3) return pageLines(pieces);

  // The margin is where most titles start. (A page's header may start further left, and a wrapped
  // title may itself begin with a date.)
  const counts = new Map<number, number>();
  for (const f of all) counts.set(Math.round(f.x), (counts.get(Math.round(f.x)) ?? 0) + 1);
  const margin = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const beyond = dates.filter((f) => f.x > margin + 20);

  const dateLeft = Math.min(...dates.map((f) => f.x));
  const others = all.filter((f) => !STARTS_WITH_DATE.test(f.text));
  const titlesOnRight = others.filter((f) => f.x > dateLeft + 20).length > others.length / 2;
  const boundary = titlesOnRight
    ? Math.min(...others.filter((f) => f.x > dateLeft + 20).map((f) => f.x)) - 3
    : Math.min(...beyond.map((f) => f.x)) - 3;
  if (!Number.isFinite(boundary)) return pageLines(pieces);

  const out: { y: number; text: string }[] = [];
  let left: Fragment[] = [];
  let right: Fragment[] = [];
  const flush = () => {
    const [titleSide, dateSide] = titlesOnRight ? [right, left] : [left, right];
    // Tight tables: every line is a row of its own, so their even spacing means nothing.
    const splitRows = (cell: Fragment[]) =>
      cell.length > 1 && cell.every((f) => FULL_DATE.test(f.text) && titleSide.some((t) => near(t.y, f.y, 2)))
        ? cell.map((f) => [f]) : [cell];
    const dateCells = cells(dateSide).flatMap(splitRows);
    const rowStarts = dateCells.filter((c) => c.length === 1).map((c) => c[0].y);
    const titleCells = cells(titleSide).flatMap((cell) => {
      const parts: Fragment[][] = [];
      for (const f of cell) {
        const startsRow = rowStarts.some((y) => near(y, f.y, 2));
        if (!parts.length || startsRow) parts.push([f]);
        else parts.at(-1)!.push(f);
      }
      return parts;
    });
    const used = new Set<Fragment[]>();
    for (const date of dateCells) {
      let best: Fragment[] | null = null;
      for (const title of titleCells) {
        if (used.has(title)) continue;
        // Same first line, or overlapping heights: the same row.
        const touches = near(title[0].y, date[0].y, 2)
          || (title[0].y >= date.at(-1)!.y - 2 && title.at(-1)!.y <= date[0].y + 2);
        if (touches && (!best || Math.abs(middle(title) - middle(date)) < Math.abs(middle(best) - middle(date)))) best = title;
      }
      if (best) used.add(best);
      out.push({ y: Math.max(date[0].y, best?.[0].y ?? 0), text: best ? `${joined(best)}\t${joined(date)}` : joined(date) });
    }
    for (const title of titleCells) if (!used.has(title)) out.push({ y: title[0].y, text: joined(title) });
    left = [];
    right = [];
  };

  for (const line of lines) {
    const across = line.some((f) => f.x < boundary && f.right > boundary + 12);
    if (across) {
      flush();
      out.push({ y: line[0].y, text: line.map((f) => f.text).join('\t') });
      continue;
    }
    for (const f of line) (f.x < boundary ? left : right).push(f);
  }
  flush();
  return out.sort((a, b) => b.y - a.y).map((l) => l.text);
}
