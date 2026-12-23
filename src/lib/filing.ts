// Smart upload: decides where a file belongs from its name and first pages, with plain rules
// and no guessing. When two places are about equally likely it says so, and the user picks.

import type { Category, Course, CourseTopic } from './types';
import { db, nowIso } from './db';
import { findDates, looksLikeAcademicCalendar } from './academicCalendar';
import { weekOf } from './exams';
import { extensionOf, fileType } from './files';
import { COURSE_CODE, looksLikeSyllabus, readSyllabus } from './syllabus';
import { fold, squash, words } from './textMatch';

export type FilingKind = 'library' | 'homework' | 'syllabus' | 'calendar' | 'document' | 'photo'
  /** Photos of an exam schedule or a weekly timetable. */
  | 'exams' | 'timetable';

export interface FilingContext {
  courses: Course[];
  topics: CourseTopic[];
  /** Names of files already in the libraries, to recognise a series ("Lec 04.pdf" after "Lec 03.pdf"). */
  files: { course_id: number; name: string }[];
  /** Learned from corrections: name pattern → course, or null for Documents. */
  memory: Map<string, number | null>;
  now: Date;
}

export interface CourseGuess {
  courseId: number;
  score: number;
}

export interface Filing {
  kind: FilingKind;
  /** Best first; empty when nothing points to a course. */
  courses: CourseGuess[];
  /** True when the best place is clear enough to file without asking. */
  sure: boolean;
  topicId: number | null;
  /** Homework: suggested task. */
  task: { title: string; due: { day: string; time: string | null } | null } | null;
  /** A syllabus of a course that isn't in the app yet. */
  newCourse: { code: string; title: string } | null;
}

/** "Lecture_04 (1).pdf" and "Lecture_05.pdf" → "lecture": what stays the same in a series. */
export const namePattern = (name: string): string =>
  words(name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' ').replace(/\(\d+\)/g, ' ').replace(/(\p{L})(\d)/gu, '$1 $2').replace(/(\d)(\p{L})/gu, '$1 $2'))
    .filter((w) => !/^\d+$/.test(w)).join(' ');

const COMMON = new Set(
  ('introduction intro to the of and in for with on a an ii iii iv course lecture lectures week chapter part review semester midterm final exam ' +
   'giris ve ile icin ders hafta konu bolum genel tekrar sinav donem engineering muhendislik').split(' '),
);
const meaningful = (text: string) => words(text).filter((w) => w.length >= 3 && !COMMON.has(w));

const DOCUMENT_NAME = /\b(cv|resume|curriculum vitae|ozgecmis|transcripts?|transkript|not dokumu|certificates?|sertifika|ogrenci belgesi|student certificate|passport|pasaport|kimlik|dilekce|petition|motivation letter|niyet mektubu|cover letter|on yazi|diploma|reference letter|referans mektubu|recommendation letter|toefl|ielts|yds|yokdil|mezuniyet belgesi|internship form|staj (formu|belgesi)|sgk|invoice|fatura)\b/;
const HOMEWORK = /\b(hw|homeworks?|assignments?|odevi?|odevleri|problem sets?|pset|proje odevi|lab report|lab raporu|take home)(?=\d|\b)/;
const DUE = /\b(due|deadline|submit (by|before|until)|submission|hand in|teslim|son (gun|tarih)|en gec)\b/;

const MONTH_DAY = /\b(\d{1,2})\s*(?:st|nd|rd|th)?\s+(\p{L}{3,9})\b(?!\s*\d{4})/u;

/** The due date in a homework sheet: a date in a line that talks about handing in. */
export function readDue(text: string, now: Date): { day: string; time: string | null } | null {
  const lines = text.split('\n').map((l) => l.replace(/\t/g, ' '));
  for (const [i, line] of lines.entries()) {
    if (!DUE.test(fold(line))) continue;
    // "Due date:" may stand in one cell or line and the date in the next.
    for (const candidate of [line, `${line} ${lines[i + 1] ?? ''}`]) {
      let found = findDates(candidate);
      let rest = candidate;
      if (!found) {
        // "due 12 November": this year, or the next when that is long past.
        const m = MONTH_DAY.exec(candidate);
        if (m) {
          const withYear = (y: number) => findDates(`${m[1]} ${m[2]} ${y}`);
          found = withYear(now.getFullYear());
          if (found && now.getTime() - new Date(`${found.days[0]}T00:00`).getTime() > 120 * 86_400_000) found = withYear(now.getFullYear() + 1);
          rest = candidate;
        }
      }
      if (!found) continue;
      const time = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b(?![./]?\d)/.exec(rest.replace(/\d{1,2}[./]\d{1,2}[./]\d{4}/g, ' '));
      return { day: found.days.at(-1)!, time: time ? `${time[1].padStart(2, '0')}:${time[2]}` : null };
    }
  }
  return null;
}

/** 3 for "Week 3", "Hafta_03", "W3 - Torsion.pdf", "lecture4.pdf". Lecture numbers are only a hint. */
export function weekInName(name: string): { week: number; sure: boolean } | null {
  const s = fold(name.replace(/\.[^.]+$/, '')).replace(/[_.-]+/g, ' ');
  const sure = /(?:\bweek|\bhafta|\bwk|\bw)\s*0*(\d{1,2})\b/.exec(s) ?? /\b0*(\d{1,2})\s*(?:week|hafta)\b/.exec(s);
  if (sure) return { week: Number(sure[1]), sure: true };
  const hint = /(?:\blecture|\blec|\bders|\bl|\bslides?|\bch|\bchapter|\bunit)\s*0*(\d{1,2})\b/.exec(s);
  return hint ? { week: Number(hint[1]), sure: false } : null;
}

function guessCourses(name: string, text: string, ctx: FilingContext): CourseGuess[] {
  const nameWords = words(name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' '));
  const nameSquashed = nameWords.join('');
  const top = fold(text.slice(0, 6000));
  const topSquashed = squash(text.slice(0, 1500));
  const topWords = new Set(words(text.slice(0, 6000)));
  const pattern = namePattern(name);

  return ctx.courses.map((c) => {
    let score = 0;
    const code = squash(c.name);
    // A code must not be part of a longer one: "ce301" is not "ce3012".
    const codeRe = code.length >= 3 ? new RegExp(`(?<![a-z0-9])${[...code].join('[\\s_-]*')}(?!\\d)`) : null;
    const squashedRe = code.length >= 4 ? new RegExp(`${code}(?!\\d)`) : null;
    if (codeRe?.test(fold(name))) score += 10;
    else if (squashedRe?.test(nameSquashed)) score += 7;
    if (codeRe?.test(top.slice(0, 1500))) score += 8;
    else if (squashedRe?.test(topSquashed)) score += 5;
    else if (codeRe?.test(top)) score += 4;

    const title = meaningful(c.title);
    if (title.length) {
      const inName = title.filter((w) => nameWords.includes(w)).length / title.length;
      const inText = title.filter((w) => topWords.has(w)).length / title.length;
      if (inName === 1) score += title.length > 1 ? 7 : 4;
      else if (inName >= 0.5) score += 2;
      if (top.includes(words(c.title).join(' ')) && title.length > 1) score += 5;
      else if (inText === 1) score += 2;
    }
    const surname = words(c.instructor).filter((w) => w.length > 2 && !/^(dr|prof|doc|ogr|uyesi|gor|assoc|asst|lecturer)$/.test(w)).at(-1);
    if (surname && surname.length > 3 && topWords.has(surname)) score += 3;

    if (pattern && ctx.memory.get(pattern) === c.id) score += 9;
    if (pattern.length >= 4 && ctx.files.some((f) => f.course_id === c.id && namePattern(f.name) === pattern)) score += 4;

    // The best matching topic of the course: slides rarely name their course, but do name their subject.
    const topicScore = Math.max(0, ...ctx.topics.filter((t) => t.course_id === c.id).map((t) => topicMatch(t, nameWords, top.slice(0, 500))));
    score += Math.min(5, topicScore);
    return { courseId: c.id, score };
  }).filter((g) => g.score > 0).sort((a, b) => b.score - a.score);
}

/** How well a topic's own words show up in the file name (2 points a word) and on its first page (1 point). */
function topicMatch(topic: CourseTopic, nameWords: string[], firstPage: string): number {
  const own = meaningful(topic.title.replace(/^\s*(week|hafta)?\s*\d+\s*[.·:–-]*\s*(hafta|week)?/i, ''));
  if (!own.length) return 0;
  const close = (w: string, list: string[]) => list.some((x) => x === w || (w.length >= 6 && x.length >= 5 && (x.startsWith(w.slice(0, -1)) || w.startsWith(x.slice(0, -1)))));
  const page = words(firstPage);
  const hits = own.reduce((n, w) => n + (close(w, nameWords) ? 2 : close(w, page) ? 1 : 0), 0);
  return hits * (own.length <= 2 || hits >= own.length ? 1.5 : 1);
}

export function guessTopic(name: string, text: string, topics: CourseTopic[]): number | null {
  const fromName = weekInName(name);
  const firstLines = text.split('\n').slice(0, 12);
  const inText = firstLines.map((l) => weekOf(l) ?? Number(/\b(?:week|hafta)\s*0*(\d{1,2})\b/.exec(fold(l))?.[1] ?? 0)).find((w) => w > 0);
  const week = fromName?.sure ? fromName.week : (inText ?? null);
  if (week) {
    const topic = topics.find((t) => weekOf(t.title) === week);
    if (topic) return topic.id;
  }
  const nameWords = words(name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' '));
  const ranked = topics.map((t) => ({ t, score: topicMatch(t, nameWords, fold(text.slice(0, 500))) })).sort((a, b) => b.score - a.score);
  // The course is known here, so one matching word ("Torsion of circular shafts") is enough.
  if (ranked[0] && ranked[0].score >= 1.5 && ranked[0].score > (ranked[1]?.score ?? 0)) return ranked[0].t.id;
  // Two topics with the same name ("Bending" in weeks 6 and 7): the first of them.
  if (ranked[0]?.score >= 1.5) return ranked.filter((r) => r.score === ranked[0].score).map((r) => r.t).sort((a, b) => a.sort_order - b.sort_order)[0].id;
  return null;
}

/** "ce477_hw-03 (1).pdf" → "Homework 3" with the course named by the task itself. */
function homeworkTitle(name: string, text: string): string {
  const first = text.split('\n').map((l) => l.replace(/\t/g, ' ').trim()).slice(0, 10)
    .find((l) => HOMEWORK.test(fold(l)) && l.length <= 80 && !DUE.test(fold(l)));
  if (first) return first.replace(/\s+/g, ' ');
  return name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s*\(\d+\)\s*$/, '').replace(/\s+/g, ' ').trim();
}

export function fileAway(name: string, text: string, calendarText: string, ctx: FilingContext): Filing {
  const s = fold(name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' '));
  const base = { topicId: null, task: null, newCourse: null };
  if (fileType(name) === 'image') return { ...base, kind: 'photo', courses: guessCourses(name, '', ctx), sure: false };

  const codeInText = COURSE_CODE.test(text.slice(0, 400));
  if (/akademik takvim|academic calendar/.test(s) || (!codeInText && !/syllabus/.test(s) && looksLikeAcademicCalendar(calendarText))) {
    return { ...base, kind: 'calendar', courses: [], sure: true };
  }

  const courses = guessCourses(name, text, ctx);
  const [best, second] = courses;
  const clear = Boolean(best && best.score >= 7 && best.score - (second?.score ?? 0) >= 4);

  if (/\b(syllabus|izlence|izlencesi)\b/.test(s) || looksLikeSyllabus(text)) {
    const found = readSyllabus(text);
    const known = found.code ? ctx.courses.find((c) => squash(c.name) === squash(found.code!)) : undefined;
    if (known) return { ...base, kind: 'syllabus', courses: [{ courseId: known.id, score: 20 }], sure: true };
    return {
      ...base, kind: 'syllabus', courses: found.code ? [] : courses, sure: !found.code && clear,
      newCourse: found.code ? { code: found.code, title: found.title ?? '' } : null,
    };
  }

  // Your own papers. A lecture about "certificates" still has a course code or a learned place.
  const learned = ctx.memory.get(namePattern(name));
  if (learned === null || (DOCUMENT_NAME.test(s) && !(best && best.score >= 10))) return { ...base, kind: 'document', courses, sure: true };

  const top = fold(text.slice(0, 900));
  const isHomework = HOMEWORK.test(s) || (HOMEWORK.test(top) && DUE.test(fold(text.slice(0, 4000))));
  const isSolution = /\b(solutions?|cozum\w*|answers?|key)\b/.test(s);
  if (isHomework && !isSolution) {
    return { ...base, kind: 'homework', courses, sure: false, task: { title: homeworkTitle(name, text), due: readDue(text, ctx.now) } };
  }

  const topicId = best ? guessTopic(name, text, ctx.topics.filter((t) => t.course_id === best.courseId)) : null;
  return { ...base, kind: best || extensionOf(name) !== '' ? 'library' : 'document', courses, sure: clear, topicId };
}

/** The category a homework task goes in: the one named after homework, else the first. */
export const homeworkCategory = (categories: Category[]): Category | undefined =>
  categories.find((c) => /assignment|homework|odev/.test(fold(c.name))) ?? categories[0];
export const examCategory = (categories: Category[], name: string): Category | undefined => {
  const s = fold(name);
  const re = /final/.test(s) ? /final/ : /quiz|kisa/.test(s) ? /quiz|kisa sinav/ : /midterm|vize|ara sinav/;
  return categories.find((c) => re.test(fold(c.name))) ?? categories.find((c) => /exam|sinav/.test(fold(c.name))) ?? categories[0];
};

// ---------- what was learned from corrections ----------

export async function filingMemory(): Promise<Map<string, number | null>> {
  const rows = await (await db()).select<{ pattern: string; course_id: number | null }[]>('SELECT pattern, course_id FROM filing_memory');
  return new Map(rows.map((r) => [r.pattern, r.course_id]));
}

/** Files named like this one go to this course from now on (null = Documents). */
export async function rememberPlace(name: string, courseId: number | null): Promise<void> {
  const pattern = namePattern(name);
  if (pattern.length < 3) return; // "3.pdf" says nothing about the next file
  await (await db()).execute(
    `INSERT INTO filing_memory (pattern, course_id, updated_at) VALUES ($1, $2, $3)
     ON CONFLICT(pattern) DO UPDATE SET course_id = excluded.course_id, updated_at = excluded.updated_at`,
    [pattern, courseId, nowIso()],
  );
}
