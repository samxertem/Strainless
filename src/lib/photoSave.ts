// Saves what was found in a photographed schedule, after the user checked it. Both return
// a function that takes everything back.

import type { AcademicEvent, Category, Course, CourseSession, Item } from './types';
import { CATEGORY_COLORS } from './types';
import { createCourse, deleteCourse, listCourses, saveSessions, type SessionFields } from './courses';
import { joinDue, splitDue, toDateInput } from './dates';
import { createItem, deleteItem, updateItem } from './db';
import { examKind, type ExamKind } from './exams';
import { squash } from './textMatch';

export type Undo = () => Promise<void>;

/** The open exam of the same course and kind, if it's in the app already. */
export const sameExam = (items: Item[], categoriesById: Map<number, Category>, course: string, kind: ExamKind | null): Item | undefined =>
  items.find((i) => {
    if (i.status === 'done' || !i.course || squash(i.course) !== squash(course)) return false;
    const k = examKind(i, categoriesById.get(i.category_id));
    return k !== null && (kind === null || kind === 'exam' || k === kind || k === 'exam');
  });

export const isAt = (item: Item, day: string, time: string): boolean => {
  const due = splitDue(item);
  return due.date === day && due.time === time;
};

export interface ExamToSave {
  title: string;
  course: string;
  categoryId: number;
  day: string;
  time: string;
  /** "18:15–20:15 · M203" */
  note: string;
  /** Already in the app: only its date changes. */
  existing: Item | undefined;
}

/** A course that isn't in the app yet, with the semester that is running or comes next. */
export async function newCourse(name: string, existing: number, events: AcademicEvent[], title = ''): Promise<number> {
  const today = toDateInput(new Date());
  const end = events.filter((e) => e.kind === 'term_end' && e.end_day >= today).sort((a, b) => a.end_day.localeCompare(b.end_day))[0];
  const start = end && events.filter((e) => e.kind === 'term_start' && e.start_day < end.end_day).sort((a, b) => b.start_day.localeCompare(a.start_day))[0];
  return createCourse({ name, title, instructor: '', color: CATEGORY_COLORS[(existing * 5) % CATEGORY_COLORS.length], term_start: start?.start_day ?? null, term_end: end?.end_day ?? null });
}

const removeCourses = async (ids: number[]) => {
  for (const c of await listCourses()) if (ids.includes(c.id)) await deleteCourse(c);
};

/** Runs the steps; when one fails, those before it are taken back, so there is never half a schedule. */
async function together(steps: ((undo: Undo[]) => Promise<void>)[]): Promise<Undo> {
  const undos: Undo[] = [];
  const undo = async () => { for (const u of undos.splice(0).reverse()) await u(); };
  try {
    for (const step of steps) await step(undos);
  } catch (e) {
    await undo();
    throw e;
  }
  return undo;
}

export async function saveExams(exams: ExamToSave[], events: AcademicEvent[]): Promise<Undo> {
  const have = await listCourses();
  const known = new Set(have.map((c) => squash(c.name)));
  return together(exams.map((e) => async (undo) => {
    if (!known.has(squash(e.course))) {
      const id = await newCourse(e.course, known.size, events);
      known.add(squash(e.course));
      undo.push(() => removeCourses([id]));
    }
    const due = joinDue(e.day, e.time);
    if (e.existing) {
      const { id, due_at, all_day, notes_md } = e.existing;
      await updateItem(id, { ...due, ...(notes_md.trim() || !e.note ? {} : { notes_md: e.note }) });
      undo.push(() => updateItem(id, { due_at, all_day, notes_md }));
      return;
    }
    const course = have.find((c) => squash(c.name) === squash(e.course))?.name ?? e.course;
    const id = await createItem({ title: e.title, category_id: e.categoryId, course, ...due });
    undo.push(() => deleteItem(id));
    if (e.note) await updateItem(id, { notes_md: e.note });
  }));
}

const fields = (s: CourseSession | SessionFields): SessionFields => ({ weekday: s.weekday, start_time: s.start_time, end_time: s.end_time, kind: s.kind, location: s.location });

/** Each course gets exactly these classes; what it had before comes back with undo. */
export async function saveTimetable(classes: Map<string, SessionFields[]>, courses: Course[], sessions: CourseSession[], events: AcademicEvent[]): Promise<Undo> {
  let count = courses.length;
  return together([...classes].map(([name, list]) => async (undo) => {
    const course = courses.find((c) => squash(c.name) === squash(name));
    if (course) {
      const before = sessions.filter((s) => s.course_id === course.id).map(fields);
      undo.push(() => saveSessions(course.id, before));
      await saveSessions(course.id, list);
      return;
    }
    const id = await newCourse(name, count++, events);
    undo.push(() => removeCourses([id]));
    await saveSessions(id, list);
  }));
}
