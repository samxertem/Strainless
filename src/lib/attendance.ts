// Attendance ("devamsızlık"), counted in class hours the way universities do, and the
// academic calendar that decides which classes happen at all.

import type {
  AcademicEvent, AttendanceMark, AttendanceRule, AttendanceStatus, ClassOccurrence, Course, CourseSession, ExtraClass, SessionKind,
} from './types';
import { classesBetween, weekdayOf } from './courses';
import { addDays } from './dates';
import { db } from './db';

/**
 * Class hours of one meeting. An hour is 50 minutes plus a 10 minute break, so
 * 09:00–11:50 is 3 hours, and so is 09:00–12:00.
 */
export function classHours(start: string, end: string): number {
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return Math.max(1, Math.round((minutes(end) - minutes(start) + 10) / 60));
}

export const markKey = (courseId: number, day: string, startTime: string) => `${courseId}|${day}|${startTime}`;
export const keyOf = (c: ClassOccurrence) => markKey(c.course.id, c.day, c.session.start_time);

export interface AttendancePart {
  /** 'all' when one limit covers everything, else lectures and labs apart. */
  part: 'all' | 'theory' | 'lab';
  /** Hours held in the whole semester, without cancelled classes and days off. */
  total: number;
  /** Hours that may be missed. */
  allowed: number;
  missed: number;
  /** Hours that may still be missed; negative when over. */
  left: number;
  went: number;
  /** Past classes nobody has answered for yet. */
  unmarked: ClassOccurrence[];
  /** No term dates: the total is worked out from 14 weeks. */
  estimated: boolean;
}

export interface TimetableData {
  sessions: CourseSession[];
  events: AcademicEvent[];
  extras: ExtraClass[];
}

const isLab = (kind: SessionKind) => kind === 'lab';
const WEEKS_WITHOUT_DATES = 14;

/** Every class of one course in its semester; without term dates, those up to now. */
export function classesOfTerm(course: Course, data: TimetableData, marks: AttendanceMark[], now: Date): { classes: ClassOccurrence[]; dated: boolean } {
  const day = (key: string) => new Date(`${key}T00:00`);
  const dated = Boolean(course.term_start && course.term_end);
  const firstMark = marks.filter((m) => m.course_id === course.id).map((m) => m.day).sort()[0];
  const from = course.term_start ? day(course.term_start) : firstMark ? day(firstMark) : now;
  const to = course.term_end ? day(course.term_end) : now;
  return { classes: classesBetween(data.sessions, [course], from, to, data), dated };
}

export function attendanceOf(course: Course, rule: AttendanceRule, data: TimetableData, marks: AttendanceMark[], now: Date): AttendancePart[] {
  const own = data.sessions.filter((s) => s.course_id === course.id);
  const { classes, dated } = classesOfTerm(course, data, marks, now);
  const byKey = new Map(marks.filter((m) => m.course_id === course.id).map((m) => [markKey(m.course_id, m.day, m.start_time), m]));
  const labsApart = rule.lab_percent !== null && (own.some((s) => isLab(s.kind)) || classes.some((c) => isLab(c.session.kind)));

  const count = (part: AttendancePart['part'], percent: number, belongs: (k: SessionKind) => boolean): AttendancePart => {
    let total = 0;
    let missed = part === 'lab' ? 0 : rule.missed_before;
    let went = 0;
    const unmarked: ClassOccurrence[] = [];
    const seen = new Set<string>();
    for (const c of classes) {
      if (!belongs(c.session.kind)) continue;
      const mark = byKey.get(keyOf(c));
      seen.add(keyOf(c));
      if (mark?.status === 'cancelled') continue;
      const hours = classHours(c.session.start_time, c.session.end_time);
      total += hours;
      if (mark?.status === 'missed' || (mark?.status === 'report' && rule.reports_count)) missed += hours;
      else if (mark?.status === 'went') went += hours;
      else if (!mark && c.end <= now) unmarked.push(c);
    }
    // Answers for classes the timetable no longer has (it was changed mid-semester) still count.
    for (const [key, m] of byKey) {
      if (seen.has(key) || !belongs(m.kind) || m.status === 'cancelled') continue;
      const hours = classHours(m.start_time, m.end_time);
      total += hours;
      if (m.status === 'missed' || (m.status === 'report' && rule.reports_count)) missed += hours;
      else if (m.status === 'went') went += hours;
    }
    if (!dated) {
      total = WEEKS_WITHOUT_DATES * own.filter((s) => belongs(s.kind)).reduce((n, s) => n + classHours(s.start_time, s.end_time), 0);
    }
    // The tiny addition keeps 40 h × 30 % = 11.999… from becoming 11.
    const allowed = Math.floor((total * (100 - percent)) / 100 + 1e-6);
    return { part, total, allowed, missed, left: allowed - missed, went, unmarked, estimated: !dated };
  };

  if (!labsApart) return [count('all', rule.percent, () => true)];
  return [count('theory', rule.percent, (k) => !isLab(k)), count('lab', rule.lab_percent!, isLab)];
}

/** How close to the limit: decides the wording and the (soft) colour. */
export function attendanceMood(p: AttendancePart, weeklyHours: number): 'fine' | 'close' | 'over' {
  if (p.left < 0) return 'over';
  return p.left <= Math.max(1, weeklyHours) ? 'close' : 'fine';
}

/** Classes that ended in the last two weeks without an answer, newest first. */
export function classesToMark(courses: Course[], rules: Map<number, AttendanceRule>, data: TimetableData, marks: AttendanceMark[], now: Date): ClassOccurrence[] {
  const marked = new Set(marks.map((m) => markKey(m.course_id, m.day, m.start_time)));
  const counted = courses.filter((c) => rules.has(c.id));
  return classesBetween(data.sessions, counted, addDays(now, -13), now, data)
    .filter((c) => c.end <= now && !marked.has(keyOf(c)))
    .reverse();
}

/** The week of the semester a day is in: 1 = the week classes start. Null outside the term. */
export function weekOfTerm(course: Pick<Course, 'term_start' | 'term_end'>, day: Date): number | null {
  if (!course.term_start) return null;
  const start = new Date(`${course.term_start}T00:00`);
  const monday = addDays(start, -weekdayOf(start));
  const week = Math.floor(Math.round((day.getTime() - monday.getTime()) / 3_600_000) / (24 * 7)) + 1;
  return week >= 1 && week <= 20 ? week : null;
}

// ---------- storage ----------

export const listMarks = async () => (await db()).select<AttendanceMark[]>('SELECT * FROM attendance ORDER BY day, start_time');
export const listExtras = async () => (await db()).select<ExtraClass[]>('SELECT * FROM extra_classes ORDER BY day, start_time');
export const listRules = async () => (await db()).select<AttendanceRule[]>('SELECT * FROM attendance_rules');
export const listEvents = async () => (await db()).select<AcademicEvent[]>('SELECT * FROM academic_events ORDER BY start_day, end_day, id');

/** Saves the answer for one class; null takes it back. */
export async function setMark(c: ClassOccurrence, status: AttendanceStatus | null): Promise<void> {
  const d = await db();
  if (!status) {
    await d.execute('DELETE FROM attendance WHERE course_id = $1 AND day = $2 AND start_time = $3', [c.course.id, c.day, c.session.start_time]);
    return;
  }
  await d.execute(
    `INSERT INTO attendance (course_id, day, start_time, end_time, kind, status) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT(course_id, day, start_time) DO UPDATE SET status = excluded.status, end_time = excluded.end_time, kind = excluded.kind`,
    [c.course.id, c.day, c.session.start_time, c.session.end_time, c.session.kind, status],
  );
}

export async function saveRule(rule: AttendanceRule): Promise<void> {
  await (await db()).execute(
    `INSERT INTO attendance_rules (course_id, percent, lab_percent, reports_count, missed_before) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT(course_id) DO UPDATE SET percent = excluded.percent, lab_percent = excluded.lab_percent,
       reports_count = excluded.reports_count, missed_before = excluded.missed_before`,
    [rule.course_id, rule.percent, rule.lab_percent, rule.reports_count, rule.missed_before],
  );
}
export const deleteRule = async (courseId: number) => (await db()).execute('DELETE FROM attendance_rules WHERE course_id = $1', [courseId]);

export async function addExtraClass(c: Omit<ExtraClass, 'id'>): Promise<void> {
  await (await db()).execute(
    'INSERT INTO extra_classes (course_id, day, start_time, end_time, kind, location) VALUES ($1, $2, $3, $4, $5, $6)',
    [c.course_id, c.day, c.start_time, c.end_time, c.kind, c.location.trim()],
  );
}
export async function deleteExtraClass(c: ExtraClass): Promise<void> {
  const d = await db();
  await d.execute('DELETE FROM attendance WHERE course_id = $1 AND day = $2 AND start_time = $3', [c.course_id, c.day, c.start_time]);
  await d.execute('DELETE FROM extra_classes WHERE id = $1', [c.id]);
}

export type EventFields = Omit<AcademicEvent, 'id'>;
export async function addEvent(e: EventFields): Promise<number> {
  const r = await (await db()).execute(
    `INSERT INTO academic_events (title, kind, start_day, end_day, start_time, replaces_day, no_classes) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [e.title.trim(), e.kind, e.start_day, e.end_day, e.start_time, e.replaces_day, e.no_classes],
  );
  return r.lastInsertId as number;
}
export async function updateEvent(id: number, e: EventFields): Promise<void> {
  await (await db()).execute(
    `UPDATE academic_events SET title = $1, kind = $2, start_day = $3, end_day = $4, start_time = $5, replaces_day = $6, no_classes = $7 WHERE id = $8`,
    [e.title.trim(), e.kind, e.start_day, e.end_day, e.start_time, e.replaces_day, e.no_classes, id],
  );
}
export const deleteEvent = async (id: number) => (await db()).execute('DELETE FROM academic_events WHERE id = $1', [id]);

/** Adds events that aren't there yet, so reading the same calendar twice changes nothing. Returns the new ids. */
export async function addEvents(events: EventFields[]): Promise<number[]> {
  const have = new Set((await listEvents()).map((e) => `${e.kind}|${e.start_day}|${e.end_day}|${e.title}`));
  const ids: number[] = [];
  for (const e of events) if (!have.has(`${e.kind}|${e.start_day}|${e.end_day}|${e.title.trim()}`)) ids.push(await addEvent(e));
  return ids;
}
