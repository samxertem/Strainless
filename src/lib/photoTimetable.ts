// Finds the weekly timetable in a photo or screenshot: which course, which weekday, from when
// to when, where. Days may stand across the top or down the side, or the whole may be a list.

import type { Course, CourseSession } from './types';
import { findCourses, findTimes, middle, overlapX, phrases, shared, weekdayOf, type Time, type Word } from './photoWords';
import { fold } from './textMatch';

export interface PhotoClass {
  course: string;
  known: boolean;
  /** 0 for Monday, as in the timetable of a course. */
  weekday: number | null;
  start: string | null;
  end: string | null;
  kind: CourseSession['kind'];
  room: string;
  unsure: boolean;
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const centre = (w: Word) => (w.x0 + w.x1) / 2;
/** Breaks between lessons are at most this long; a longer gap means two separate classes. */
const BREAK = 20;

/** Lessons begin at even intervals. An hour out of step with the next one, by a single digit, was misread: 06:30, 09:25, 10:20 → 08:30. */
function mendHours(labels: Time[]): void {
  const at = labels.map((l) => minutes(l.start));
  const steps = at.slice(1).map((m, i) => m - at[i]).sort((a, b) => a - b);
  const step = steps[Math.floor(steps.length / 2)];
  if (labels.length < 4 || steps.filter((s) => s === step).length < steps.length / 2) return;
  for (let i = labels.length - 1; i >= 0; i--) { // from the end, so a mended hour helps the one before it
    const l = labels[i];
    const expected = at[i + 1] !== undefined && at[i + 2] === at[i + 1] + step ? at[i + 1] - step : at[i - 2] !== undefined && at[i - 1] === at[i - 2] + step ? at[i - 1] + step : null;
    if (expected === null || expected < 0 || expected === at[i]) continue;
    const right = clock(expected);
    if ([...right].filter((c, k) => c !== l.start[k]).length === 1) { l.start = right; at[i] = expected; }
  }
}

interface Slot { start: number; end: number; from: number; to: number }

export function readTimetable(all: Word[], courses: Course[]): PhotoClass[] {
  const list = phrases(all.filter((w) => w.text.trim() && w.confidence > 15));
  const width = Math.max(1, ...all.map((w) => w.x1)) - Math.min(0, ...all.map((w) => w.x0));
  const height = Math.max(1, ...all.map((w) => w.y1));
  const anchors = findCourses(list, courses);
  const days = list.flatMap((p) => { const d = weekdayOf(p.text); return d === null ? [] : [{ ...p, weekday: (d + 6) % 7 }]; });
  const times = list.flatMap(findTimes);
  if (!anchors.length || !days.length) return [];

  // Days in one row mean columns; else they are rows or headings.
  const lead = days.reduce((best, d) => { const row = days.filter((x) => Math.abs(middle(x) - middle(d)) < (d.y1 - d.y0) * 1.2); return row.length > best.length ? row : best; }, [] as typeof days);
  const across = lead.length >= 3 || (lead.length === 2 && lead.length === days.length);

  // The hours down the side (or across the top): each reaches to where the next begins.
  const place = (w: Word) => (across ? middle(w) : centre(w));
  const inHead = (t: Time) => (across ? t.x0 < Math.min(...lead.map((d) => d.x0)) : middle(t) < Math.min(...days.map(middle)));
  const labels = times.filter(inHead).sort((a, b) => place(a) - place(b));
  mendHours(labels);
  const slots: Slot[] = labels.map((l, i) => {
    const before = i ? (place(labels[i - 1]) + place(l)) / 2 : place(l) - (labels[1] ? (place(labels[1]) - place(l)) / 2 : height);
    const after = labels[i + 1] ? (place(l) + place(labels[i + 1])) / 2 : place(l) + (i ? (place(l) - place(labels[i - 1])) / 2 : height);
    const start = minutes(l.start);
    const next = labels[i + 1] ? minutes(labels[i + 1].start) : 0;
    return { start, end: l.end ? minutes(l.end) : next > start && next - start <= 60 ? next : start + 50, from: before, to: after };
  });

  const out: (PhotoClass & { at: Word })[] = [];
  for (const a of anchors) {
    // Everything that belongs to this class: its table cell, else what is closest to its name.
    const cell = a.cell && a.cell.x1 - a.cell.x0 < width * 0.5 && a.cell.y1 - a.cell.y0 < height * 0.6 ? a.cell : null;
    const lineHeight = a.y1 - a.y0;
    const mine = (w: Word) => {
      if (cell) return centre(w) > cell.x0 && centre(w) < cell.x1 && middle(w) > cell.y0 && middle(w) < cell.y1;
      if (!across) return Math.abs(middle(w) - middle(a)) < lineHeight * 0.9;
      return overlapX(w, a) > 0 && middle(w) - middle(a) > -lineHeight * 1.5 && middle(w) - middle(a) < lineHeight * 3.5 && !anchors.some((o) => o !== a && Math.abs(middle(o) - middle(w)) < Math.abs(middle(a) - middle(w)));
    };

    const day = across
      ? [...lead].sort((x, y) => Math.abs(centre(x) - centre(cell ? { ...a, x0: cell.x0, x1: cell.x1 } : a)) - Math.abs(centre(y) - centre(cell ? { ...a, x0: cell.x0, x1: cell.x1 } : a)))[0]
      : days.filter((d) => Math.abs(middle(d) - middle(a)) < lineHeight * 0.9)[0]
        ?? (slots.length ? [...days].sort((x, y) => Math.abs(middle(x) - middle(a)) - Math.abs(middle(y) - middle(a)))[0] : days.filter((d) => middle(d) < middle(a)).pop());

    const written = times.filter((t) => !labels.includes(t) && mine(t))[0] ?? (slots.length ? undefined : times.filter(mine)[0]);
    let start = written ? minutes(written.start) : null;
    let end = written?.end ? minutes(written.end) : null;
    if (start === null && slots.length) {
      const span = cell ? (across ? { from: cell.y0, to: cell.y1 } : { from: cell.x0, to: cell.x1 }) : { from: place(a) - 1, to: place(a) + 1 };
      // Of a tall cell, every hour that lies mostly inside it.
      const inside = slots.filter((s) => Math.min(s.to, span.to) - Math.max(s.from, span.from) > (s.to - s.from) * 0.5);
      const used = inside.length ? inside : slots.filter((s) => place(a) >= s.from && place(a) < s.to);
      if (used.length) { start = used[0].start; end = used[used.length - 1].end; }
    }

    const beside = list.filter(mine);
    const text = fold(beside.map((p) => p.text).join(' '));
    const room = beside.flatMap((p) => p.words.map((w, i) => ({ w, text: /^\p{Lu}$/u.test(w.text) && p.words[i + 1] ? `${w.text} ${p.words[i + 1].text}` : w.text })))
      .find(({ w, text: r }) => /^\p{Lu}{1,2}[\s-]?\d{2,4}$/u.test(r) && shared(w, a) === 0)?.text ?? '';
    out.push({
      at: a, course: a.code, known: Boolean(a.course), weekday: day?.weekday ?? null, start: start === null ? null : clock(start), end: end === null ? (start === null ? null : clock(start + 50)) : clock(end),
      kind: /\b(lab|laboratuvar\w*|laboratory)\b/.test(text) ? 'lab' : /\b(ps|problem session|uygulama|tutorial|recitation)\b/.test(text) ? 'ps' : 'lecture', room,
      unsure: !day || start === null || end === null || end <= start || Boolean(a.doubt || written?.doubt) || (a.confidence < 55 && !a.course),
    });
  }

  // One lesson an hour, written again in each hour, is one class.
  out.sort((a, b) => (a.weekday ?? 9) - (b.weekday ?? 9) || (a.start ?? '').localeCompare(b.start ?? ''));
  const joined: PhotoClass[] = [];
  for (const { at: _, ...c } of out) {
    const same = joined.find((x) => x.course === c.course && x.weekday === c.weekday && x.kind === c.kind && x.start && x.end && c.start && c.end
      && minutes(c.start) >= minutes(x.start) && minutes(c.start) - minutes(x.end) <= BREAK);
    if (!same) { joined.push(c); continue; }
    if (c.end! > same.end!) same.end = c.end;
    same.room ||= c.room;
    same.unsure ||= c.unsure;
  }
  return joined;
}

export const looksLikeTimetable = (classes: PhotoClass[], words: Word[]): boolean => {
  const whole = classes.filter((c) => c.weekday !== null && c.start);
  return whole.length >= 2 && new Set(words.flatMap((w) => weekdayOf(w.text) ?? [])).size >= 2;
};
