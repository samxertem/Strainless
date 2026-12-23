// Smart upload, the part that touches files: looks inside what was dropped, picked, shared or
// photographed, puts it in its place, and can undo that. The deciding itself is in filing.ts.

import type { Course, CourseSession, CourseTopic, SchoolData } from './types';
import { addAttachments, createItem, deleteItem } from './db';
import { classesBetween, addCourseFiles, deleteCourseFile, getCourseFile, listCourseFiles, listAllCourseFiles, listAllTopics } from './courses';
import { addDocuments, deleteDocument, getDocument, listDocuments } from './documents';
import { addDays, joinDue } from './dates';
import { readDocument } from './documentText';
import { weekOf } from './exams';
import { fileAway, filingMemory, guessTopic, type Filing } from './filing';
import { fileType, readPicked, scanPaths } from './files';
import { looksLikeSchedule, readExams, type PhotoExam } from './examPhoto';
import { t } from './i18n';
import { looksLikeTimetable, readTimetable, type PhotoClass } from './photoTimetable';
import { weekOfTerm } from './attendance';

export interface Incoming {
  path: string;
  name: string;
  size: number;
  /** First pages, line by line, and the same laid out for reading calendars. */
  text: string;
  calendarText: string;
  filing: Filing;
  /** Found in a photo. */
  exams?: PhotoExam[];
  classes?: PhotoClass[];
}

export type Place = { kind: 'course'; courseId: number; topicId: number | null } | { kind: 'documents' };

export interface Placed {
  place: Place;
  /** The same file was there already, so nothing was copied. */
  already: boolean;
  undo: () => Promise<void>;
}

export interface SmartContext {
  courses: Course[];
  sessions: CourseSession[];
  school: SchoolData;
  now: Date;
}

/** Reading a photo takes a few seconds; a whole album of the board isn't searched for schedules. */
const PHOTOS_READ_AT_ONCE = 3;

/** Bigger files are judged by their name only; reading them would hold everything up. */
const LOOK_INSIDE_UP_TO = 60 * 1024 * 1024;

/** When a photo was taken, from names like "IMG_20261221_101500" or "WhatsApp Image 2026-12-21 at 10.15.00". */
export function timeInName(name: string): Date | null {
  const m = /(20\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?([0-2]\d|3[01])(?:\D{1,4}([01]\d|2[0-3])[-_.:]?([0-5]\d))?/.exec(name);
  if (!m || !m[4]) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return Number.isNaN(d.getTime()) || d.getDate() !== Number(m[3]) ? null : d;
}

const HOUR = 3_600_000;

/** The class a photo was taken in: the one running then, or one that ended up to an hour before. */
export function classOfPhoto(at: Date, { courses, sessions, school }: SmartContext): { courseId: number; running: boolean } | null {
  const that = classesBetween(sessions, courses, at, at, school);
  const running = that.filter((c) => c.start.getTime() - 10 * 60_000 <= at.getTime() && at <= c.end);
  if (running.length) return { courseId: running[0].course.id, running: running.length === 1 };
  const before = that.filter((c) => c.end <= at && at.getTime() - c.end.getTime() <= HOUR).pop();
  return before ? { courseId: before.course.id, running: false } : null;
}

const topicOfWeek = (course: Course | undefined, topics: CourseTopic[], at: Date): number | null => {
  const week = course && weekOfTerm(course, at);
  return (week && topics.find((t) => t.course_id === course.id && weekOf(t.title) === week)?.id) || null;
};

/** Looks at everything that came in. Folders are opened; their names help to decide. */
export async function lookAt(paths: string[], ctx: SmartContext, onProgress: (done: number, total: number) => void, wanted?: 'exams' | 'timetable'): Promise<{ files: Incoming[]; topics: CourseTopic[] }> {
  const [scan, topics, files, memory] = await Promise.all([scanPaths(paths), listAllTopics(), listAllCourseFiles(), filingMemory()]);
  const context = {
    courses: ctx.courses, topics, files: files.map((f) => ({ course_id: f.course_id, name: f.original_name })), memory, now: ctx.now,
  };
  const photos = scan.files.filter((f) => fileType(f.name) === 'image').length;
  const out: Incoming[] = [];
  for (const [i, f] of scan.files.entries()) {
    onProgress(i, scan.files.length);
    let text = '';
    let calendarText = '';
    if (f.size <= LOOK_INSIDE_UP_TO) {
      try {
        const doc = await readDocument(f.name, await readPicked(f.path));
        text = doc?.pages.join('\n') ?? '';
        calendarText = doc?.calendar ?? '';
      } catch (e) {
        console.warn(`could not look inside ${f.name}`, e); // damaged or locked: the name still helps
      }
    }
    const filing = fileAway(f.name, [...f.folders, text].filter(Boolean).join('\n'), calendarText, context);
    let exams: PhotoExam[] | undefined;
    let classes: PhotoClass[] | undefined;
    // Photos taken with the board button have their place already.
    if (filing.kind === 'photo' && f.size <= LOOK_INSIDE_UP_TO && (wanted || (photos <= PHOTOS_READ_AT_ONCE && !f.name.startsWith(`${t('Board')} 20`)))) {
      try {
        const words = await (await import('./photoText')).readPhoto(await readPicked(f.path), true);
        exams = readExams(words, ctx.courses, ctx.now);
        classes = readTimetable(words, ctx.courses);
        if (wanted ? wanted === 'exams' : looksLikeSchedule(exams)) filing.kind = 'exams';
        else if (wanted || looksLikeTimetable(classes, words)) filing.kind = 'timetable';
      } catch (e) {
        console.warn(`could not read ${f.name}`, e);
        if (wanted) throw new Error(t('This picture can’t be read. Try a JPG or PNG, or a screenshot.'));
      }
    }
    if (filing.kind === 'photo') {
      const at = timeInName(f.name) ?? ctx.now;
      const seen = classOfPhoto(at, ctx);
      if (seen && !filing.courses.some((c) => c.score >= 7)) {
        filing.courses = [{ courseId: seen.courseId, score: 10 }, ...filing.courses.filter((c) => c.courseId !== seen.courseId)];
        filing.sure = seen.running;
      }
      const best = ctx.courses.find((c) => c.id === filing.courses[0]?.courseId);
      filing.topicId = topicOfWeek(best, topics, at);
    }
    out.push({ path: f.path, name: f.name, size: f.size, text, calendarText, filing, exams, classes });
  }
  return { files: out, topics };
}

/** The topic a file belongs to in a course the user picked by hand. */
export const topicFor = (file: Incoming, course: Course, topics: CourseTopic[], now: Date): number | null =>
  file.filing.kind === 'photo'
    ? topicOfWeek(course, topics, timeInName(file.name) ?? now)
    : guessTopic(file.name, file.text, topics.filter((t) => t.course_id === course.id));

export async function put(file: Incoming, place: Place): Promise<Placed> {
  const nothing = async () => {};
  if (place.kind === 'documents') {
    if ((await listDocuments()).some((d) => d.original_name === file.name && d.size === file.size)) return { place, already: true, undo: nothing };
    const [id] = await addDocuments([file.path]);
    return { place, already: false, undo: async () => { const d = await getDocument(id); if (d) await deleteDocument(d); } };
  }
  const same = (await listCourseFiles(place.courseId)).find((f) => f.original_name === file.name && f.size === file.size);
  if (same) return { place: { ...place, topicId: same.topic_id }, already: true, undo: nothing };
  const [id] = await addCourseFiles(place.courseId, [file.path], place.topicId);
  return { place, already: false, undo: async () => { const f = await getCourseFile(id); if (f) await deleteCourseFile(f); } };
}

/** A task with the file attached. */
export async function putAsTask(file: Incoming, task: { title: string; categoryId: number; course: string | null; day: string; time: string }): Promise<() => Promise<void>> {
  const id = await createItem({ title: task.title, category_id: task.categoryId, course: task.course, ...joinDue(task.day, task.time) });
  try {
    await addAttachments(id, [file.path]);
  } catch (e) {
    await deleteItem(id); // no task without its file
    throw e;
  }
  return () => deleteItem(id);
}

/** Classes around now, for "take a photo of the board": the running one, else the last one today. */
export function classForCamera(ctx: SmartContext) {
  const today = classesBetween(ctx.sessions, ctx.courses, ctx.now, ctx.now, ctx.school);
  return today.find((c) => c.start <= ctx.now && ctx.now <= c.end) ?? today.filter((c) => c.end <= ctx.now && ctx.now <= addDays(c.end, 1)).pop() ?? null;
}
