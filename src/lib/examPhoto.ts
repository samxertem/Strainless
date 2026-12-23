// Finds exams in the words read from a photo or screenshot of an exam schedule: which course,
// which day, what time. Works with where the words stand, so lists, cards, tables and
// timetables all do. Whatever isn't certain is marked, and nothing is saved without the user.

import type { Course } from './types';
import { findDates, MONTHS } from './academicCalendar';
import { toDateInput } from './dates';
import type { ExamKind } from './exams';
import { findCourses, findTimes, middle, overlapX, part, phrases, digits, shared, weekdayOf, type Anchor, type Phrase, type Word } from './photoWords';
import { fold } from './textMatch';

export interface PhotoExam {
  /** The name of one of the courses, or the code as it stands in the photo. */
  course: string;
  known: boolean;
  kind: ExamKind | null;
  day: string | null;
  start: string | null;
  end: string | null;
  room: string | null;
  /** Worth a second look: read badly, or parts that contradict each other. */
  unsure: boolean;
}

const MONTH_NAMES = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const DAY_MONTH = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?[\\s./-]*(${MONTH_NAMES})(?![a-z])`);
const MONTH_DAY = new RegExp(`(?<![a-z])(${MONTH_NAMES})\\s+(\\d{1,2})(?!\\d|[:.]\\d)`);
const MONTH_ALONE = new RegExp(`(?<![a-z])(${MONTH_NAMES})(?![a-z])`);

const KIND_WORDS: [ExamKind, RegExp][] = [['quiz', /\bquiz|\bguiz|kisa sinav/], ['midterm', /mid-?\s?term|\bvize|ara sinav/], ['final', /\bfinal|(donem|yariyil) sonu/]];
const kindIn = (text: string): ExamKind | null => KIND_WORDS.find(([, re]) => re.test(fold(text)))?.[0] ?? null;

interface Clue extends Word { full?: string; date?: number; month?: number; weekday?: number }
function findClues(p: Phrase): Clue[] {
  const whole = findDates(p.text);
  if (whole) return whole.days.length === 1 ? [{ ...part(p, whole.from, whole.to), full: whole.days[0], weekday: weekdayOf(p.text) ?? undefined }] : [];
  const s = fold(p.text);
  const weekday = weekdayOf(p.text) ?? undefined;
  const dm = DAY_MONTH.exec(s);
  const md = dm ? null : MONTH_DAY.exec(s);
  if (dm || md) {
    const m = (dm ?? md)!;
    const date = Number(dm ? dm[1] : md![2]);
    if (date >= 1 && date <= 31) return [{ ...part(p, m.index, m.index + m[0].length), date, month: MONTHS[dm ? dm[2] : md![1]], weekday }];
  }
  // "09/11", or "09.11 Pazartesi": with a dot alone it could as well be a time.
  const numeric = /(?<![\d./])(\d{1,2})([./])(\d{1,2})(?![\d./])/.exec(s);
  if (numeric && (numeric[2] === '/' || weekday !== undefined) && Number(numeric[1]) <= 31 && Number(numeric[3]) >= 1 && Number(numeric[3]) <= 12) {
    return [{ ...part(p, numeric.index, numeric.index + numeric[0].length), date: Number(numeric[1]), month: Number(numeric[3]), weekday }];
  }
  if (weekday !== undefined) {
    // "6 Çarşamba"; not the hours or the course code of a weekly timetable.
    const n = /(?<![\d:.])([12]?\d|3[01])(?:st|nd|rd|th)?[\s.,]+(?=\p{L})/u.exec(s) ?? /\p{L}{3}[\s.,]+([12]?\d|3[01])\s*$/u.exec(s);
    return [{ ...p, weekday, date: n && Number(n[1]) ? Number(n[1]) : undefined }];
  }
  const month = MONTH_ALONE.exec(s);
  if (month && p.words.length === 1) return [{ ...p, month: MONTHS[month[1]] }];
  const bare = digits(p.text.trim());
  if (p.words.length === 1 && /^\d{1,2}$/.test(bare) && Number(bare) >= 1 && Number(bare) <= 31) return [{ ...p, date: Number(bare) }];
  return [];
}

/** The days a schedule is about, from "6–12 January 2027" or "January 2027" anywhere in it; else the coming months. */
function possibleDays(list: Phrase[], now: Date): { days: Date[]; stated: boolean } {
  const between = (from: Date, to: Date) => {
    const days: Date[] = [];
    for (let d = new Date(from); d <= to && days.length < 400; d.setDate(d.getDate() + 1)) days.push(new Date(d));
    return days;
  };
  for (const p of list) {
    const found = findDates(p.text);
    if (found && found.days.length > 1) return { days: between(new Date(`${found.days[0]}T00:00`), new Date(`${found.days[found.days.length - 1]}T00:00`)), stated: true };
  }
  const months = new Set<string>();
  for (const p of list) for (const m of fold(p.text).matchAll(new RegExp(`(?<![a-z])(${MONTH_NAMES})\\s+(20\\d\\d)(?!\\d)`, 'g'))) months.add(`${m[2]}-${MONTHS[m[1]]}`);
  if (months.size) return { days: [...months].flatMap((k) => { const [y, m] = k.split('-').map(Number); return between(new Date(y, m - 1, 1), new Date(y, m, 0)); }), stated: true };
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
  return { days: between(from, new Date(from.getFullYear(), from.getMonth(), from.getDate() + 210)), stated: false };
}

function resolve(clues: Clue[], days: Date[], stated: boolean, now: Date): { day: string | null; unsure: boolean } {
  const full = clues.find((c) => c.full);
  const weekday = clues.find((c) => c.weekday !== undefined)?.weekday;
  if (full) return { day: full.full!, unsure: weekday !== undefined && new Date(`${full.full}T00:00`).getDay() !== weekday };
  const date = clues.find((c) => c.date)?.date;
  const month = clues.find((c) => c.month)?.month;
  const fits = (d: Date) => (!month || d.getMonth() + 1 === month) && (!date || d.getDate() === date);
  if ((!date && weekday === undefined) || (!month && !stated && (!date || weekday === undefined))) return { day: null, unsure: true };
  const today = toDateInput(now);
  // The first day still to come, if there is one: nobody photographs last month's schedule.
  const pick = (list: Date[]) => list.find((d) => toDateInput(d) >= today) ?? list[list.length - 1];
  const byDate = days.filter(fits);
  const both = weekday === undefined ? byDate : byDate.filter((d) => d.getDay() === weekday);
  if (both.length === 1) return { day: toDateInput(both[0]), unsure: false };
  if (both.length > 1) return date ? { day: toDateInput(pick(both)), unsure: !month && !stated } : { day: null, unsure: true };
  if (date && byDate.length) return { day: toDateInput(pick(byDate)), unsure: true }; // the weekday says otherwise
  if (date && month) { // outside the stated days: read on its own
    const own = new Date(now.getFullYear() + (month < now.getMonth() - 3 ? 1 : 0), month - 1, date);
    return own.getMonth() === month - 1 ? { day: toDateInput(own), unsure: true } : { day: null, unsure: true };
  }
  return { day: null, unsure: true };
}

export function readExams(all: Word[], courses: Course[], now: Date): PhotoExam[] {
  const list = phrases(all.filter((w) => w.text.trim() && w.confidence > 15));
  const anchors = findCourses(list, courses);
  if (!anchors.length) return [];
  const times = list.flatMap(findTimes);
  let clues = list.flatMap(findClues);
  // A number on its own is a day only under or beside a weekday or month, or in their column; never a row number.
  const named = clues.filter((c) => c.weekday !== undefined || c.month);
  clues = clues.filter((c) => c.full || c.weekday !== undefined || c.month || (!clues.some((x) => x.full) && named.some((n) => overlapX(n, c) > 0)));

  // Rows: courses at about the same height share one.
  const rows: Anchor[][] = [];
  for (const a of anchors) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(middle(row[0]) - middle(a)) < Math.max(a.y1 - a.y0, row[0].y1 - row[0].y0) * 0.7) row.push(a);
    else rows.push([a]);
  }
  const at = rows.map((r) => middle(r[0]));
  const gaps = at.slice(1).map((y, i) => y - at[i]).sort((a, b) => a - b);
  const pitch = gaps[Math.floor((gaps.length - 1) / 2)] ?? 8 * (anchors[0].y1 - anchors[0].y0);

  // Is the day written over a group of exams, like a heading? Then it isn't at the height of any course.
  const heading = (c: Word) => !at.some((y) => Math.abs(y - middle(c)) < pitch * 0.35);
  const dayClues = clues.filter((c) => c.full || c.date || c.weekday !== undefined);
  const under = dayClues.length > 0 && dayClues.filter(heading).length > dayClues.length / 2 && dayClues.some((c) => middle(c) < at[0]);

  const { days, stated } = possibleDays(list, now);
  const inRows = (w: Word) => middle(w) > at[0] - pitch / 2 && middle(w) < at[at.length - 1] + pitch / 2;
  const general = kindIn(list.filter((p) => !inRows(p)).map((p) => p.text).join('\n')) ?? null;

  const exams: PhotoExam[] = [];
  rows.forEach((row, r) => {
    const top = r ? Math.max((at[r - 1] + at[r]) / 2, at[r] - pitch) : at[r] - pitch / 2;
    const bottom = r < rows.length - 1 ? Math.min((at[r] + at[r + 1]) / 2, at[r] + pitch) : at[r] + pitch / 2;
    const inRow = <X extends Word>(x: X) => middle(x) >= top && middle(x) < bottom;
    for (const a of row) {
      const apart = (x: Word) => Math.max(0, Math.max(a.x0, x.x0) - Math.min(a.x1, x.x1)) + Math.abs(middle(x) - middle(a)) * 2;
      const nearest = <X extends Word>(from: X[]) => [...from].sort((x, y) => apart(x) - apart(y));
      // With several courses side by side, something belongs to the closest of them.
      const mine = <X extends Word>(x: X) => row.length === 1 || !row.some((o) => o !== a && Math.max(0, Math.max(o.x0, x.x0) - Math.min(o.x1, x.x1)) < Math.max(0, Math.max(a.x0, x.x0) - Math.min(a.x1, x.x1)));
      const time = nearest(times.filter(inRow).filter(mine))[0] ?? (row.length > 1 ? nearest(times.filter(inRow))[0] : undefined);

      let borrowed = false;
      let own = under ? [] : nearest(clues.filter(inRow).filter(mine));
      if (!own.some((c) => c.full || c.date || c.weekday !== undefined)) {
        // The closest day above; in a timetable, the one at the top of the same column.
        const above = dayClues.filter((c) => middle(c) < middle(a));
        const column = above.filter((c) => overlapX(c, a) > 0);
        const from = rows.some((x) => x.length > 1) && column.length ? column : above;
        const last = [...from].sort((x, y) => middle(y) - middle(x))[0];
        const near = last && clues.filter((c) => Math.abs(middle(c) - middle(last)) < 2.5 * (last.y1 - last.y0) && (from !== column || overlapX(c, last) > 0));
        own = last && (time || under) ? near! : [];
        borrowed = own.length > 0 && !under && from !== column;
      }
      const found = own.length ? resolve(own, days, stated, now) : { day: null, unsure: true };
      if (!found.day && !time) continue; // only mentioned: "FENG 497 isn't in the schedule"

      const beside = list.filter((p) => inRow(p) && mine(p));
      const room = beside.flatMap((p) => p.words.map((w, i) => ({ w, text: /^\p{Lu}$/u.test(w.text) && p.words[i + 1] ? `${w.text} ${p.words[i + 1].text}` : w.text })))
        .find(({ w, text }) => /^\p{Lu}[\s-]?\d{2,4}$/u.test(text) && shared(w, a) === 0)?.text ?? null;
      const used = [a, ...(time ? [time] : []), ...own];
      const exam: PhotoExam = {
        course: a.code, known: Boolean(a.course), kind: kindIn(beside.map((p) => p.text).join('\n')) ?? general, day: found.day,
        start: time?.start ?? null, end: time?.end && time.end > time.start ? time.end : null, room,
        unsure: found.unsure || borrowed || !time || used.some((w) => w.doubt || (w.confidence < 55 && /\d/.test(w.text))) || Boolean(time.end && time.end <= time.start),
      };
      if (!exams.some((e) => e.course === exam.course && e.day === exam.day && e.kind === exam.kind)) exams.push(exam);
    }
  });
  return exams;
}

/** Whether a photo is an exam schedule at all, and not a board that mentions a course or a weekly timetable. */
export const looksLikeSchedule = (exams: PhotoExam[]): boolean => {
  const dated = exams.filter((e) => e.day);
  return dated.some((e) => e.kind) ? dated.length >= 2 || dated.some((e) => e.start) : dated.filter((e) => e.start && !e.unsure).length >= 2;
};
