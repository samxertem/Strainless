// Reads a syllabus: course code and lecturer, the weekly topics, how the grade is made up,
// class hours per week, exam dates and the attendance rule. Written around the standard
// "Course Introduction and Application Information" form Turkish universities use, with
// fallbacks for free-form ones. Everything found is shown to the user before it is saved.

import { findDates } from './academicCalendar';
import { fold } from './textMatch';

export interface SyllabusWeek {
  week: number;
  subject: string;
  /** Exam weeks aren't topics. */
  exam: 'midterm' | 'final' | null;
}

export interface GradePartFound {
  name: string;
  count: number;
  /** Percent of the course grade, all of them together. */
  weight: number;
}

export interface AttendanceRuleFound {
  /** Share of classes that must be attended. */
  percent: number;
  part: 'all' | 'lab' | 'theory';
  /** The sentence it was read from, to show next to the question. */
  quote: string;
}

export interface Syllabus {
  code: string | null;
  title: string | null;
  lecturer: string | null;
  theoryHours: number | null;
  labHours: number | null;
  weeks: SyllabusWeek[];
  grading: GradePartFound[];
  attendance: AttendanceRuleFound[];
  exams: { name: string; day: string; time: string | null }[];
}

export const COURSE_CODE = /\b([A-ZÇĞİÖŞÜ]{2,5})[\s-]?(\d{3,4}[A-Z]?)\b/u;

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
const cellsOf = (line: string) => line.split('\t').map(tidy);

/** The value next to a label: "Code<tab>CE 477", "Code: CE 477". */
function field(lines: string[], label: RegExp): string | null {
  for (const line of lines) {
    const cells = cellsOf(line).filter(Boolean);
    if (cells.length >= 2 && label.test(fold(cells[0]).replace(/\s*:$/, ''))) return cells[1].replace(/^:\s*/, '') || null;
    const m = /^([^:]{3,40}):\s*(.+)$/.exec(tidy(line));
    if (m && label.test(fold(m[1].trim()))) return m[2];
  }
  return null;
}

const realValue = (v: string | null) => (v && !/^[-–.\s]*$/.test(v) ? v : null);

const examWeek = (subject: string): SyllabusWeek['exam'] => {
  const s = fold(subject);
  if (s.length > 60 || /review|tekrar|project|proje|preparation|hazirlik/.test(s)) return null;
  if (/mid-?\s?term|ara sinav|\bvize\b/.test(s)) return 'midterm';
  if (/\bfinal\b.*(exam|sinav|week|hafta)|^finals?$|(donem|yariyil) sonu sinav/.test(s)) return 'final';
  return null;
};

function readWeeks(lines: string[]): SyllabusWeek[] {
  const weeks: SyllabusWeek[] = [];
  const push = (week: number, subject: string) => {
    const clean = tidy(subject).replace(/^[-–:.)\s]+/, '');
    if (week >= 1 && week <= 20 && clean.replace(/[^\p{L}]/gu, '').length >= 2 && !weeks.some((w) => w.week === week)) {
      weeks.push({ week, subject: clean, exam: examWeek(clean) });
    }
  };

  // The standard table: "3<tab>Torsion<tab>Chapter 3<tab>LO2", wrapped subjects start with one tab.
  const head = lines.findIndex((l) => /weekly subjects|haftalik (konular|ders)|weekly (schedule|plan|topics|outline)|course (schedule|outline)|ders plani/.test(fold(l)));
  if (head >= 0) {
    let row: { week: number; subject: string } | null = null;
    let expected = 1;
    const flush = () => { if (row) push(row.week, row.subject); row = null; };
    for (const line of lines.slice(head + 1)) {
      const s = fold(line).trim();
      if (expected > 1 && /^(course\s*(notes|\t)|course$|ders kitabi|ders notlari|evaluation|degerlendirme|suggested|onerilen|grading)/.test(s)) break;
      const m = /^\s*(?:week|hafta)?\s*(\d{1,2})\s*[.)]?\s*[\t:–-]\s*(.+)$/i.exec(line) ?? /^\s*(\d{1,2})\s+(\p{L}.+)$/u.exec(line);
      const week = m ? Number(m[1]) : 0;
      if (m && week >= expected && week <= expected + 2) {
        flush();
        row = { week, subject: cellsOf(m[2])[0] };
        expected = week + 1;
      } else if (row && /^\t[^\t]/.test(line)) {
        (row as { subject: string }).subject += ` ${cellsOf(line)[1]}`;
      }
    }
    flush();
  }
  if (weeks.length >= 3) return weeks;

  // Free form: "Week 3: Torsion", "3. Hafta - Burulma"
  weeks.length = 0;
  for (const line of lines) {
    const text = tidy(line.replace(/\t/g, ' '));
    const m = /^(?:week|hafta)\s*(\d{1,2})\s*[-–:.)]?\s*(.+)$/i.exec(text) ?? /^(\d{1,2})\s*\.?\s*(?:hafta|week)\s*[-–:.)]?\s*(.+)$/i.exec(text);
    if (m) push(Number(m[1]), m[2]);
  }
  return weeks.length >= 3 ? weeks.sort((a, b) => a.week - b.week) : [];
}

const GRADE_WORD = /quiz|homework|assignment|project|midterm|mid-term|final|lab|participation|attendance|presentation|report|seminar|exam|kisa sinav|odev|proje|ara sinav|vize|laboratuvar|uygulama|katilim|devam|sunum|rapor|sinav/;

function readGrading(lines: string[]): GradePartFound[] {
  const found: GradePartFound[] = [];
  const total = () => found.reduce((n, p) => n + p.weight, 0);
  const head = lines.findIndex((l) => /evaluation system|degerlendirme (sistemi|olcut)|^\s*(grading|assessment|notlandirma|degerlendirme)\b/.test(fold(l)));
  if (head >= 0) {
    for (const line of lines.slice(head + 1, head + 40)) {
      const cells = cellsOf(line).filter(Boolean);
      if (/^(total|toplam|ects)\b/.test(fold(cells[0] ?? ''))) break;
      // "Midterm<tab>1<tab>30<tab>X…"
      if (cells.length >= 3 && /^\d{1,2}$/.test(cells[1]) && /^%?\s?\d{1,3}\s?%?$/.test(cells[2])) {
        const weight = Number(cells[2].replace(/[^\d]/g, ''));
        if (weight > 0 && weight <= 100) found.push({ name: cells[0], count: Number(cells[1]) || 1, weight });
      }
    }
    if (found.length && Math.abs(total() - 100) < 0.5) return found;
  }
  // Free form: "Midterm: 30%", "2 quizzes (%10)", "Final %40"
  const loose: GradePartFound[] = [];
  for (const line of lines) {
    for (const piece of tidy(line.replace(/\t/g, ' ')).split(/[,;]|(?<=%)\s+(?=\p{L})/u)) {
      const s = fold(piece);
      const m = /^[\s•*-]*(?:(\d{1,2})\s*x?\s+)?(\p{L}[\p{L}\s/&-]{2,40}?)\s*[:(=–-]*\s*(?:%\s?(\d{1,3})|(\d{1,3})\s?%)\s*\)?\s*\.?$/iu.exec(piece.trim());
      if (m && GRADE_WORD.test(s)) loose.push({ name: tidy(m[2]), count: Number(m[1]) || 1, weight: Number(m[3] ?? m[4]) });
    }
  }
  const sum = loose.reduce((n, p) => n + p.weight, 0);
  return Math.abs(sum - 100) < 0.5 ? loose : found;
}

const ABSENCE = /absen|devamsiz|\bmiss(ed|ing)?\b|katilma(ma|yan)|skip/;
const PRESENCE = /attend|devam|katilim|present/;
const OBLIGATION = /require|must|mandatory|compulsory|at least|minimum|obligat|need to|have to|expected|zorunlu|en az|asgari|sart|gerek|limit|sinir|at most|up to|more than|exceed|en fazla|en cok|hakki|asan|asmasi|gecemez|under|below|alti|less than/;

/** "70% attendance is required", "Devamsızlık sınırı %30'dur", "you may miss at most 20% of the labs". */
function readAttendance(text: string): AttendanceRuleFound[] {
  const out: AttendanceRuleFound[] = [];
  const sentences = text.replace(/\t/g, ' ').replace(/\n(?=\p{Ll})/gu, ' ').split(/(?<=[.;!?])\s+(?=[\p{Lu}•\d(])|\n/u);
  for (const raw of sentences) {
    const quote = tidy(raw);
    const s = fold(quote);
    if (quote.length > 400 || !(ABSENCE.test(s) || PRESENCE.test(s)) || !OBLIGATION.test(s)) continue;
    // One sentence can hold two rules: "70% of lectures and 80% of labs".
    const clauses = s.split(/[,;]|\band\b|\bve\b|\bbut\b|\bile\b/);
    const NUMBER = /%\s?(\d{2,3})|(\d{2,3})\s?(?:%|percent)|yuzde\s+(\d{2})/;
    const twoRules = clauses.filter((c) => NUMBER.test(c)).length > 1;
    for (const clause of clauses) {
      const m = NUMBER.exec(clause);
      const n = m ? Number(m[1] ?? m[2] ?? m[3]) : 0;
      if (n < 5 || n > 100) continue;
      const lab = /\blab|laboratuvar|uygulama/.test(clause);
      const theory = /lecture|theor|teorik|kuramsal/.test(clause);
      const part = lab && !theory ? 'lab' : theory && !lab && twoRules ? 'theory' : 'all';
      // "%30 devamsızlık hakkı" is about missing classes; "attendance below 70%" is about being there.
      const aboutMissing = ABSENCE.test(s) && !(n >= 60 && /attend(?!ance limit)|devam (zorunlu|mecbur|sart)|en az|at least/.test(s));
      const percent = aboutMissing ? 100 - n : n;
      if (percent >= 50 && !out.some((r) => r.part === part)) out.push({ percent, part, quote });
    }
  }
  return out;
}

/** "Midterm: 12 November 2026, 14:00" anywhere outside the weekly table. */
function readExams(lines: string[]): Syllabus['exams'] {
  const out: Syllabus['exams'] = [];
  for (const line of lines) {
    const text = tidy(line.replace(/\t/g, ' '));
    const found = findDates(text);
    const m = /(mid-?\s?term(?: exam)?(?: \d)?|final(?: exam)?|quiz(?: \d+)?|ara s[ıi]nav(?: \d)?|vize|k[ıi]sa s[ıi]nav(?: \d+)?|final s[ıi]nav[ıi])/iu.exec(text);
    if (!found || found.days.length !== 1 || !m || text.length > 160) continue;
    const time = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b(?![./]\d)/.exec(text.slice(found.to));
    const name = m[1].charAt(0).toLocaleUpperCase('en') + m[1].slice(1);
    if (!out.some((e) => e.day === found.days[0])) out.push({ name, day: found.days[0], time: time ? `${time[1].padStart(2, '0')}:${time[2]}` : null });
  }
  return out;
}

export function readSyllabus(text: string): Syllabus {
  const lines = text.split('\n').filter((l) => l.trim());
  const hours = (label: RegExp) => {
    const v = field(lines, label);
    return v && /^\d{1,2}$/.test(v) ? Number(v) : null;
  };
  const codeText = field(lines, /^(course )?code$|^(ders(in)? )?kodu$/) ?? lines.slice(0, 15).join(' ');
  const code = COURSE_CODE.exec(codeText);
  const lecturer = realValue(field(lines, /^(course|dersi?n?)( lecturer.*| instructor.*| veren.*| ogretim.*)?$|^(instructor|lecturer|ogretim (uyesi|elemani)).*$/));
  return {
    code: code ? `${code[1]} ${code[2]}` : null,
    title: realValue(field(lines, /^course (name|title)$|^(ders(in)? )?adi$/)),
    lecturer: lecturer && /\p{Lu}/u.test(lecturer) && !/^[^\p{L}]/u.test(lecturer) && lecturer.length < 90
      ? tidy(lecturer.replace(/\(https?:[^)]*\)?/g, '').replace(/https?:\S+/g, '')) || null : null,
    theoryHours: hours(/^(theory|teori|teorik)$/),
    labHours: hours(/^(application\/lab|practice|uygulama(\/lab)?|laboratory|lab)$/),
    weeks: readWeeks(lines),
    grading: readGrading(lines),
    attendance: readAttendance(text),
    exams: readExams(lines),
  };
}

/** Whether a text is a syllabus: it says so near the top, or has both weekly topics and a grading table. */
export function looksLikeSyllabus(text: string): boolean {
  const top = fold(text.slice(0, 2500));
  if (/course introduction and application information|\bsyllabus\b|ders izlencesi|ders tanitim|ders bilgi (formu|paketi)/.test(top)) return true;
  const s = readSyllabus(text);
  return s.weeks.length >= 8 && s.grading.length >= 2;
}

/** Topics named the way the course page expects them, without the exam weeks. */
export const topicTitles = (weeks: SyllabusWeek[], weekWord = 'Week'): string[] =>
  weeks.filter((w) => !w.exam).map((w) => `${weekWord} ${w.week} · ${w.subject}`);
