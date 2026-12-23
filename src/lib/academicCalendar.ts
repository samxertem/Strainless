// Reads a university's academic calendar (pasted from its web page, or from a PDF or Word
// file) into dated events. It only reads; the user checks the list before anything is saved.

import { fold } from './textMatch';

export type AcademicKind =
  | 'term_start' | 'term_end' | 'holiday' | 'makeup' | 'midterms' | 'finals' | 'add_drop' | 'withdrawal' | 'other';

export interface CalendarEntry {
  title: string;
  kind: AcademicKind;
  /** 'YYYY-MM-DD', both inclusive. */
  start: string;
  end: string;
  /**
   * Holidays: classes stop at this time on the first day ("after 12.00"); null = the whole day.
   * Make-up days: only classes from this time on are held again.
   */
  startTime: string | null;
  /** Make-up days: the day whose classes are held instead. */
  replaces: string | null;
  /** Regular classes aren't held. */
  noClasses: boolean;
}

export type Term = 'fall' | 'spring' | 'summer';

export interface CalendarSection {
  /** "ASSOCIATE AND UNDERGRADUATE PROGRAMS"; empty when the calendar covers only one. */
  programme: string;
  term: Term | null;
  entries: CalendarEntry[];
}

export const MONTHS: Record<string, number> = {
  ocak: 1, subat: 2, mart: 3, nisan: 4, mayis: 5, haziran: 6, temmuz: 7, agustos: 8, eylul: 9, ekim: 10, kasim: 11, aralik: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH = `(${Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|')})`;

const isoDay = (y: number, m: number, d: number): string | null => {
  const date = new Date(y, m - 1, d);
  if (date.getMonth() !== m - 1 || date.getDate() !== d || y < 2000 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

interface FoundDates {
  days: string[];
  /** Where in the text the dates begin and end. */
  from: number;
  to: number;
}

/**
 * Every date in a text, in order. Understands "21 September 2026", "21.09.2026", "September 21, 2026",
 * "07-15 November 2026", "04-05-06 May 2027", "23 November-11 December 2026" and Turkish month names.
 */
export function findDates(text: string): FoundDates | null {
  const s = fold(text);
  const days: { at: number; end: number; day: string }[] = [];
  const add = (at: number, end: number, y: number, m: number, d: number) => {
    const day = isoDay(y, m, d);
    if (day && !days.some((x) => x.at < end && at < x.end && x.day === day)) days.push({ at, end, day });
  };

  // "1-2-3 May 2027" and "21 September 2026"; the days before a month share it.
  for (const m of s.matchAll(new RegExp(`(?<!\\d)(\\d{1,2}(?:\\s*(?:-|,|/|&|ve|and)\\s*\\d{1,2})*)(?:st|nd|rd|th)?\\.?\\s*${MONTH}\\.?,?\\s*(\\d{4})(?!\\d)`, 'g'))) {
    for (const d of m[1].match(/\d+/g)!) add(m.index, m.index + m[0].length, Number(m[3]), MONTHS[m[2]], Number(d));
  }
  // "23 November - 11 December 2026": the first half takes its year from the second.
  for (const m of s.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})\\s*${MONTH}\\s*(?:-|until|to|ile)\\s*(\\d{1,2})\\s*${MONTH}\\s*(\\d{4})`, 'g'))) {
    const first = MONTHS[m[2]];
    add(m.index, m.index + m[0].length, Number(m[5]) - (first > MONTHS[m[4]] ? 1 : 0), first, Number(m[1]));
  }
  // "September 21, 2026" and "September 21-25, 2026"
  for (const m of s.matchAll(new RegExp(`${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*-\\s*(\\d{1,2}))?,\\s*(\\d{4})(?!\\d)`, 'g'))) {
    for (const d of [m[2], m[3]]) if (d) add(m.index, m.index + m[0].length, Number(m[4]), MONTHS[m[1]], Number(d));
  }
  // "21.09.2026", "21/09/2026", and "07-15.11.2026"
  for (const m of s.matchAll(/(?<![\d.])(?:(\d{1,2})\s*-\s*)?(\d{1,2})[./](\d{1,2})[./](\d{4})(?!\d)/g)) {
    for (const d of [m[1], m[2]]) if (d) add(m.index, m.index + m[0].length, Number(m[4]), Number(m[3]), Number(d));
  }
  // "2026-09-21"
  for (const m of s.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) add(m.index, m.index + m[0].length, Number(m[1]), Number(m[2]), Number(m[3]));

  if (!days.length) return null;
  return {
    days: [...new Set(days.map((d) => d.day))].sort(),
    from: Math.min(...days.map((d) => d.at)),
    to: Math.max(...days.map((d) => d.end)),
  };
}

const KINDS: [AcademicKind, RegExp, RegExp?][] = [
  ['makeup', /make-?\s?up class|make-?\s?up (day|lecture|course)|telafi/],
  // Announcing or applying for an exam is not the exam, and approving a change is the adviser's date.
  ['other', /announce|aciklan|ilan|application|basvuru|exemption|muafiyet|proficiency|yeterli|placement|duzey|make-?\s?up exam|mazeret|butunleme|adviser|advisor|danisman|registration fee|mali kayit/],
  ['holiday', /bayram|holiday|yilbasi|new year|\btatil|\b(republic|victory|labou?r|national sovereignty|youth|democracy)\b.* day\b/],
  ['midterms', /mid-?\s?term|ara sinav|\bvize/],
  ['finals', /final (exam|sinav)|\bfinals\b|\bfinaller|(yariyil|donem) sonu sinav|end-?\s?of-?\s?(term|semester) exam/],
  ['withdrawal', /withdraw|cekilme|dersten? cekil/],
  ['add_drop', /add\s*[-/&]?\s*(and\s+)?drop|ekle\w*\s*[-/&]?\s*(ve\s+)?(birak|sil|cikar)/],
  ['term_start', /(first day|start|beginning|commencement) of (the )?(courses|classes|lectures|semester|term)|(courses|classes|lectures) (begin|start)|ders(ler)?(in|lerin)? ?basla/, /module|modul/],
  ['term_end', /(last day|end) of (the )?(courses|classes|lectures|semester|term)|(courses|classes|lectures) end|ders(ler)?(in|lerin)? ?(sona er|bit|son gun|kesil)/, /module|modul/],
  // Last, because exam weeks can have no classes either.
  ['holiday', /\bno (classes|lectures|courses)\b|ders(ler)? (yapilma|islenme|yok)/],
];

export function academicKind(title: string): AcademicKind {
  const s = fold(title);
  for (const [kind, yes, no] of KINDS) if (yes.test(s) && !no?.test(s)) return kind;
  return 'other';
}

/** Kinds worth adding without being asked; the rest can still be ticked. */
export const DEFAULT_KINDS: AcademicKind[] = ['term_start', 'term_end', 'holiday', 'makeup', 'midterms', 'finals', 'add_drop', 'withdrawal'];

const TERMS: [Term, RegExp][] = [
  ['fall', /\b(fall|autumn|guz)\b/],
  ['spring', /\b(spring|bahar)\b/],
  ['summer', /\b(summer|yaz)\b/],
];
const YEAR_SPAN = /\b20\d\d\s*[-/]\s*(20)?\d\d\b/;

/** "HAZIRLIK 2026-2027 ÖĞRETİM YILI GÜZ DÖNEMİ" → programme and term; null for other lines. */
function heading(line: string): { programme: string; term: Term } | null {
  const s = fold(line);
  if (line.length > 140 || findDates(line)) return null;
  const term = TERMS.find(([, re]) => re.test(s))?.[0];
  if (!term || !/semester|term|donem|yariyil/.test(s) || !(YEAR_SPAN.test(s) || /academic year|(ogretim|akademik) yil/.test(s) || s.length < 30)) return null;
  const at = s.search(YEAR_SPAN);
  const before = at > 0 ? line.slice(0, at).replace(/[\s\-–:|]+$/, '').trim() : '';
  return { programme: before, term };
}

const cleanTitle = (text: string) => text.replace(/\s*\(\*+\)/g, '').replace(/^[\s\-–•:|]+|[\s\-–:|]+$/g, '').replace(/\s+/g, ' ').trim();
/** Calendars like to shout; "FIRST DAY OF COURSES" reads better as "First day of courses". */
function calmTitle(title: string, locale: 'tr' | 'en'): string {
  const all = title.split(' ');
  const calm = all.map((w, i) => {
    const letters = w.replace(/[^\p{L}]/gu, '');
    const isCode = /\d/.test(w) || (letters.length <= 4 && /^\d/.test(all[i + 1] ?? ''));
    if (isCode || letters.length < 2 || /[^\p{Lu}]/u.test(letters)) return w;
    const lower = w.toLocaleLowerCase(locale);
    return /^atat[uü]rk/.test(lower) ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
  }).join(' ');
  return calm.charAt(0).toLocaleUpperCase(locale) + calm.slice(1);
}

/** "after 12.00", "saat 12:00'den sonra" → "12:00" */
function afterTime(text: string): string | null {
  const s = fold(text);
  const m = /(?:after|from)\s*(\d{1,2})[.:](\d{2})/.exec(s) ?? /(\d{1,2})[.:](\d{2})\s*'?\s*\p{L}*\s*(?:sonra|itibaren)/u.exec(s);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

/** Reads one table row or line; null when it has no title or no date. */
function readRow(line: string, locale: 'tr' | 'en'): CalendarEntry | null {
  const parts = line.split('\t').map((c) => c.trim()).filter(Boolean);
  let title: string;
  let when: string;
  const dated = parts.map((c) => findDates(c));
  if (parts.length >= 2) {
    // The date cell is the last one that starts with its date ("Make-up for 29 October 2026 | 31 October 2026").
    let at = -1;
    dated.forEach((d, i) => {
      // "28 October classes will be made up" | "on a day that suits everyone": a title, not a date.
      if (d && d.from <= 3 && (i > 0 || parts[i].slice(d.to).replace(/[^\p{L}]/gu, '').length < 16)) at = i;
    });
    if (at < 0) return null;
    when = parts[at];
    title = parts.filter((_, i) => i !== at && !(dated[i] && dated[i]!.from <= 3 && parts[i].length < 40)).join(' ');
  } else {
    const found = findDates(line);
    if (!found) return null;
    const before = line.slice(0, found.from).trim();
    if (before.length >= 3) {
      title = before;
      when = line.slice(found.from);
    } else {
      title = line.slice(found.to).replace(/^[\s,;:()\-–]*(pazartesi|salı|çarşamba|perşembe|cuma(rtesi)?|pazar|(mon|tues|wednes|thurs|fri|satur|sun)day)?/iu, '');
      when = line.slice(0, found.to);
    }
  }
  title = cleanTitle(title);
  const found = findDates(when);
  if (!found || title.replace(/[^\p{L}]/gu, '').length < 3) return null;

  const kind = academicKind(title);
  return {
    title: calmTitle(title, locale),
    kind,
    start: found.days[0],
    end: found.days.at(-1)!,
    startTime: kind === 'holiday' ? afterTime(when) : kind === 'makeup' ? afterTime(title) : null,
    replaces: kind === 'makeup' ? (findDates(title)?.days[0] ?? null) : null,
    noClasses: kind === 'holiday' || kind === 'midterms' || kind === 'finals',
  };
}

/** Reads a whole calendar. One section per programme and semester, in the order they appear. */
export function readAcademicCalendar(text: string): CalendarSection[] {
  const sections: CalendarSection[] = [];
  let current: CalendarSection = { programme: '', term: null, entries: [] };
  const locale = /[ğşı]/.test(text) ? 'tr' : 'en';
  let inRemark = false;
  const lines = text.split('\n').map((l) => l.replace(/\u00a0/g, ' ')).filter((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // A heading may wrap: "… 2026-2027 ACADEMIC YEAR -" / "FALL SEMESTER".
    const wrapped = YEAR_SPAN.test(line) && !heading(line) && lines[i + 1] ? heading(`${line.trim()} ${lines[i + 1].trim()}`) : null;
    const head = heading(line) ?? wrapped;
    if (head) {
      inRemark = false;
      if (wrapped) i++;
      current = { programme: head.programme || current.programme, term: head.term, entries: [] };
      sections.push(current);
      continue;
    }
    // Footnotes, and remarks about other years with their wrapped lines.
    if (/^\s*(\(\*|\*|•)/.test(line)) {
      inRemark = true;
      continue;
    }
    if (inRemark && !line.includes('\t') && !/^\p{Lu}{4}/u.test(line)) continue;
    inRemark = false;
    const entry = readRow(line, locale);
    if (!entry) continue;
    if (!sections.length) sections.push(current);
    if (!current.entries.some((e) => e.title === entry.title && e.start === entry.start)) current.entries.push(entry);
  }
  return sections.filter((s) => s.entries.length > 0);
}

/** The programme most students are in: undergraduate, not graduate, prep or medicine. */
export function likelyProgramme(sections: CalendarSection[]): string {
  const names = [...new Set(sections.map((s) => s.programme))];
  return names.find((n) => /undergraduate|(^|[^\p{L}])lisans(?!ustu)/u.test(fold(n))) ?? names[0] ?? '';
}

const range = (s: CalendarSection) => {
  const days = s.entries.flatMap((e) => [e.start, e.end]).sort();
  return { from: days[0], to: days.at(-1)! };
};

/** The semester that is running on `day`, else the next one, else the last one. */
export function likelySection(sections: CalendarSection[], programme: string, day: string): CalendarSection | null {
  const own = sections.filter((s) => s.programme === programme);
  return own.find((s) => range(s).from <= day && day <= (s.entries.find((e) => e.kind === 'finals')?.end ?? range(s).to))
    ?? own.find((s) => range(s).from > day) ?? own.at(-1) ?? null;
}

/** Whether a text looks like an academic calendar at all, for sorting dropped files. */
export function looksLikeAcademicCalendar(text: string): boolean {
  const s = fold(text);
  if (/akademik takvim|academic calendar/.test(s.slice(0, 3000))) return true;
  const kinds = new Set(readAcademicCalendar(text).flatMap((x) => x.entries.map((e) => e.kind)));
  return kinds.has('holiday') && (kinds.has('term_start') || kinds.has('term_end')) && (kinds.has('midterms') || kinds.has('finals'));
}
