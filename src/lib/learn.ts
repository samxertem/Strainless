// Fetches course files from IEU Learn. The user signs in on Learn's own page in a separate
// window (src-tauri/src/learn.rs); here its pages are read and the files filed. Only on a computer.

import { invoke } from '@tauri-apps/api/core';
import type { AcademicEvent, Course, CourseTopic } from './types';
import { deleteCourse, listAllCourseFiles, listAllTopics, listCourses } from './courses';
import { db } from './db';
import { readDocument } from './documentText';
import { guessTopic } from './filing';
import { extensionOf, readPicked } from './files';
import { newCourse, type Undo } from './photoSave';
import { put } from './smartAdd';
import { squash } from './textMatch';

export const learn = {
  open: (title: string) => invoke<void>('learn_open', { title }),
  state: () => invoke<{ open: boolean; signed_in: boolean }>('learn_state'),
  hide: () => invoke<void>('learn_hide'),
  close: () => invoke<void>('learn_close'),
  get: (path: string) => invoke<string>('learn_get', { path }),
  switchTo: (number: string) => invoke<void>('learn_switch', { number }),
  download: (path: string, name: string) => invoke<string>('learn_download', { path, name }),
};

export interface LearnFile {
  /** Stays the same between visits. */
  key: string;
  path: string;
  name: string;
  /** "Week 3", "3 - Torsion" */
  unit: string;
}

export interface LearnCourse {
  id: string;
  /** The student number it belongs to; its files can only be fetched while that one is active. */
  number: string | null;
  code: string;
  title: string;
  files: LearnFile[];
  /** Files the teacher only lets you look at on Learn. */
  viewOnly: number;
}

// ---------- reading its pages ----------

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** "2026-1 ME 208 Mechanics of Materials 1" → ME 208, Mechanics of Materials. The last number is the section. */
export function courseTitle(heading: string): { code: string; title: string } {
  const m = /^(?:\d{4}\s*-\s*\d\s+)?(\p{Lu}{2,5}\s?\d{3}[A-Z]?)\s*(.*?)(?:\s+\d{1,2})?$/u.exec(clean(heading));
  return m ? { code: m[1], title: m[2] } : { code: clean(heading), title: '' };
}

/** The part of an address after the site's name, or null when it leads somewhere else. */
export function pathOf(url: string): string | null {
  const m = /^(?:https?:\/\/[^/]+)?(\/(?:student|uploads)\/[^#]*)$/.exec(url);
  return m ? m[1] : null;
}

/** "Lecture 3" with the ending "pdf" → "Lecture 3.pdf". */
const named = (name: string, ext: string) => (extensionOf(name) === ext.toLowerCase() || !ext ? name : `${name}.${ext}`);

interface Payload { id?: number; title?: string; type?: string; file_ext?: string; file_name?: string; download_url?: string; allow_slide_download?: number }

export function readUnitPlan(page: Document): { files: LearnFile[]; viewOnly: number; units: number } {
  const files = new Map<string, LearnFile>();
  let viewOnly = 0;
  const units = page.querySelectorAll('article[data-item-id]');
  for (const article of units) {
    const unit = clean(article.querySelector('.ovup-title-text')?.textContent) || clean(article.querySelector('.ovup-unit-eyebrow')?.textContent);
    for (const e of article.querySelectorAll('[data-rv-payload]')) {
      let p: Payload;
      try {
        p = JSON.parse(e.getAttribute('data-rv-payload') ?? '') as Payload;
      } catch {
        continue;
      }
      const path = p.download_url ? pathOf(p.download_url) : null;
      if (!path || !(p.file_name || p.file_ext)) continue; // a link or a video
      if (p.type === 'presentation' && p.allow_slide_download === 0) { viewOnly++; continue; }
      const key = `r${p.id ?? path}`;
      files.set(key, { key, path, unit, name: named(clean(p.file_name) || clean(p.title), p.file_ext ?? '') });
    }
    // Files and pictures that a teacher put into the text of a folder.
    let count = 0;
    for (const e of article.querySelectorAll('a[href*="/uploads/"], img[src*="/uploads/"]')) {
      if (e.hasAttribute('data-rv-payload') || e.closest('.ovup-unit-thumb')) continue;
      const path = pathOf(e.getAttribute('href') ?? e.getAttribute('src') ?? '');
      const ext = path ? extensionOf(path.split('?')[0]) : '';
      if (!path || !ext || files.has(path)) continue;
      const folder = clean(e.closest('[data-syl-kind="topic"]')?.querySelector('.ovup-syl-folder-title')?.textContent);
      count++;
      const text = clean(e.textContent);
      files.set(path, { key: path, path, unit, name: named(text && text.length <= 100 ? text : `${folder || unit} ${count}`, ext) });
    }
  }
  return { files: [...files.values()], viewOnly, units: units.length };
}

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html'); // inert: nothing in it runs

const courseIds = (home: Document) => [...new Set([...home.querySelectorAll('a[href*="/student/courses/"]')].flatMap((a) => /\/student\/courses\/(\d+)/.exec(a.getAttribute('href') ?? '')?.[1] ?? []))];

/** Every course of every student number, with its files. Leaves the number active that was. */
export async function readLearn(onProgress: (course: string) => void): Promise<LearnCourse[]> {
  const home = parse(await learn.get('/student'));
  const others = [...home.querySelectorAll('[data-st-num-switch]')].map((b) => b.getAttribute('data-st-num-switch') ?? '').filter((n) => /^\d+$/.test(n));
  const active = others.length ? (/\b\d{11}\b/.exec(clean(home.querySelector('header')?.textContent).split(others[0])[0])?.[0] ?? null) : null;
  const found: LearnCourse[] = [];
  let units = 0;
  const readAll = async (page: Document, number: string | null) => {
    for (const id of courseIds(page)) {
      if (found.some((c) => c.id === id)) continue;
      const plan = parse(await learn.get(`/student/courses/${id}/overview/unit-plan`));
      const heading = clean(plan.querySelector('h1')?.textContent);
      const { code, title } = courseTitle(/\d{3}/.test(heading) ? heading : clean(parse(await learn.get(`/student/courses/${id}`)).querySelector('h1')?.textContent));
      onProgress(code);
      const read = readUnitPlan(plan);
      units += read.units;
      found.push({ id, number, code, title, files: read.files, viewOnly: read.viewOnly });
    }
  };
  await readAll(home, active);
  // Without knowing the way back, the other department is left alone.
  if (active) {
    try {
      for (const n of others.filter((x) => x !== active)) {
        await learn.switchTo(n);
        await readAll(parse(await learn.get('/student')), n);
      }
    } finally {
      if (others.some((x) => x !== active)) await learn.switchTo(active);
    }
  }
  if (!found.length || !units) throw new Error('Learn looks different from what Strainless knows, so its files can’t be read right now.');
  return found;
}

// ---------- what is new ----------

/** Copies get names like "Lecture 3 (1).pdf" or "Lecture-3.pdf"; a "v3" after a "v2" is a new file, though. */
export const sameName = (name: string): string => `${squash(name.replace(/\.[^.]+$/, '').replace(/\s*\(\d+\)\s*$/, ''))}.${extensionOf(name)}`;

/** Names of the files each course has, in its library or on its tasks, by course id. */
export async function namesInCourses(courses: Course[]): Promise<Map<number, Set<string>>> {
  const attached = await (await db()).select<{ course: string; name: string }[]>(
    'SELECT i.course, a.original_name AS name FROM attachments a JOIN items i ON i.id = a.item_id WHERE i.course IS NOT NULL');
  const files = await listAllCourseFiles();
  return new Map(courses.map((c) => [c.id, new Set([
    ...files.filter((f) => f.course_id === c.id).map((f) => sameName(f.original_name)),
    ...attached.filter((a) => a.course === c.name).map((a) => sameName(a.name)),
  ])]));
}

// ---------- fetching ----------

export interface Fetch {
  course: LearnCourse;
  files: LearnFile[];
  /** null: make the course. */
  into: Course | null;
}

export interface FetchResult {
  added: number;
  /** Fetched, or found to be there already. */
  done: string[];
  failed: { name: string; error: unknown }[];
  undo: Undo;
}

/** The week or topic: from the file itself first, since Learn's weeks often lag behind the syllabus. */
const topicOf = (file: LearnFile, text: string, own: CourseTopic[]) => guessTopic(file.name, text, own) ?? guessTopic(file.unit, '', own);

export async function fetchFiles(wanted: Fetch[], active: string | null, events: AcademicEvent[], onProgress: (n: number, name: string) => void, stop: () => boolean): Promise<FetchResult> {
  const result: FetchResult = { added: 0, done: [], failed: [], undo: async () => {} };
  const undos: Undo[] = [];
  result.undo = async () => { for (const u of undos.splice(0).reverse()) await u(); };
  const topics = await listAllTopics();
  let number = active;
  let n = 0;
  try {
    for (const { course, files, into } of wanted) {
      let target = into?.id ?? null;
      for (const f of files) {
        if (stop()) return result;
        onProgress(++n, f.name);
        try {
          if (course.number && course.number !== number) {
            await learn.switchTo(course.number);
            number = course.number;
          }
          const path = await learn.download(f.path, f.name);
          const data = await readPicked(path);
          const text = await readDocument(f.name, data).then((d) => d?.pages.join('\n') ?? '', () => '');
          if (target === null) { // only once there is something to put in it
            const have = await listCourses();
            const id = await newCourse(course.code, have.length, events, course.title);
            target = id;
            undos.push(async () => { const c = (await listCourses()).find((x) => x.id === id); if (c) await deleteCourse(c); });
          }
          const placed = await put(
            { path, name: path.split(/[\\/]/).pop() ?? f.name, size: data.byteLength, text, calendarText: '', filing: { kind: 'library', courses: [], sure: true, topicId: null, task: null, newCourse: null } },
            { kind: 'course', courseId: target, topicId: topicOf(f, text, topics.filter((t) => t.course_id === target)) });
          if (!placed.already) { result.added++; undos.push(placed.undo); }
          result.done.push(f.key);
        } catch (e) {
          if (stop()) return result;
          result.failed.push({ name: f.name, error: e });
          if (!(await learn.state()).open || /signed out/.test(String(e))) return result;
        }
      }
    }
    return result;
  } finally {
    if (active && number !== active) await learn.switchTo(active).catch(() => {});
  }
}
