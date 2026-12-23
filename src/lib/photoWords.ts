// What the readers of photographed schedules share: words with their places, joined into
// phrases, and the courses, weekdays and times in them.

import type { Course } from './types';
import { MONTHS } from './academicCalendar';
import type { Box } from './photoClean';
import { editDistance, fold, words as wordsOf } from './textMatch';

/** One word in the photo. y grows downwards. */
export interface Word {
  text: string;
  /** 0–100. */
  confidence: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Two readings of the photo gave different answers here. */
  doubt?: boolean;
  /** The table cell or coloured box it stands in. */
  cell?: Box;
}

const area = (w: Word) => Math.max(1, (w.x1 - w.x0) * (w.y1 - w.y0));
export const shared = (a: Word, b: Word) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const plain = (s: string) => fold(s).replace(/[^\p{L}\p{N}]/gu, '');

/** Two readings of the same photo as one: words only one of them saw, and the surer one where they differ. */
export function mergeReadings(first: Word[], second: Word[]): Word[] {
  const out = first.map((w) => ({ ...w }));
  for (const w of second) {
    const same = out.filter((o) => shared(o, w) > 0.5 * Math.min(area(o), area(w)));
    if (!same.length) { out.push({ ...w }); continue; }
    if (same.length > 1 || plain(same[0].text) === plain(w.text)) continue;
    const differs = /\d/.test(w.text) && /\d/.test(same[0].text) && w.confidence > 50 && same[0].confidence > 50 && digits(w.text) !== digits(same[0].text);
    if (w.confidence > same[0].confidence) Object.assign(same[0], w);
    if (differs) same[0].doubt = true;
  }
  return out;
}

/** Letters that are easily read for a digit, put right: "l1" → "11", "2O6" → "206". */
export const digits = (s: string) => s.replace(/[OoQ]/g, '0').replace(/[lIıİ|!]/g, '1').replace(/[Ss$]/g, '5').replace(/B/g, '8').replace(/[Zz]/g, '2');

/** Words standing next to each other, as one piece of text. */
export interface Phrase extends Word { words: Word[] }

export function phrases(all: Word[]): Phrase[] {
  const out: Phrase[] = [];
  for (const w of [...all].sort((a, b) => a.x0 - b.x0)) {
    const h = w.y1 - w.y0;
    const mid = (w.y0 + w.y1) / 2;
    const before = out.filter((p) => {
      const last = p.words[p.words.length - 1];
      const height = Math.max(h, last.y1 - last.y0);
      return mid > last.y0 - height * 0.2 && mid < last.y1 + height * 0.2 && w.x0 - last.x1 < height * 1.1 && w.x0 - last.x1 > -height * 0.5;
    }).sort((a, b) => b.x1 - a.x1)[0];
    if (!before) { out.push({ ...w, words: [w] }); continue; }
    before.words.push(w);
    before.text += ` ${w.text}`;
    before.confidence = Math.min(before.confidence, w.confidence);
    before.doubt ||= w.doubt;
    before.x1 = Math.max(before.x1, w.x1);
    before.y0 = Math.min(before.y0, w.y0);
    before.y1 = Math.max(before.y1, w.y1);
  }
  return out.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

/** The part of a phrase that a piece of its text came from. */
export function part(p: Phrase, from: number, to: number): Word {
  let at = 0;
  const hit = p.words.filter((w) => {
    const start = at;
    at += w.text.length + 1;
    return start < to && start + w.text.length > from;
  });
  const list = hit.length ? hit : p.words;
  return {
    text: p.text.slice(from, to), cell: list[0].cell, confidence: Math.min(...list.map((w) => w.confidence)), doubt: list.some((w) => w.doubt),
    x0: Math.min(...list.map((w) => w.x0)), x1: Math.max(...list.map((w) => w.x1)), y0: Math.min(...list.map((w) => w.y0)), y1: Math.max(...list.map((w) => w.y1)),
  };
}

const WEEKDAYS = [['pazar', 'sunday', 'sun'], ['pazartesi', 'monday', 'mon', 'pzt'], ['sali', 'tuesday', 'tue'], ['carsamba', 'wednesday', 'wed', 'car'], ['persembe', 'thursday', 'thu', 'per'], ['cuma', 'friday', 'fri', 'cum'], ['cumartesi', 'saturday', 'sat', 'cmt']];

/** 0 for Sunday … 6; small reading mistakes in long names are fine. */
export function weekdayOf(text: string): number | null {
  let best: { day: number; slips: number } | null = null;
  for (const word of wordsOf(text)) {
    WEEKDAYS.forEach((names, day) => {
      for (const n of names) {
        const allowed = n.length >= 8 ? 2 : n.length >= 6 ? 1 : 0;
        const slips = editDistance(word, n, allowed);
        if (slips <= allowed && (!best || slips < best.slips)) best = { day, slips };
      }
    });
  }
  return (best as { day: number } | null)?.day ?? null;
}

/** Words that stand before a number without being a course. */
const NOT_A_CODE = /^(room|salon|sinif|derslik|amfi|lab|kat|no|blok|bina|yil|yili|guz|bahar|yaz|fall|spring|sinav|final|vize|quiz|saat|tel|sayfa|page|week|hafta|exam|and|ve|ile|to|at|on)$/;
const CODE = /(?<![\p{L}\d])(\p{Lu}{2,5})\s?-?\s?([\dOoIl]{3,4})(\p{Lu}?)(?![\p{L}\d:.])/gu;
/** Codes compared without caring about O and 0 or I and 1. */
const codeKey = (s: string) => digits(plain(s).toUpperCase());

export interface Anchor extends Word { course: Course | null; code: string }

export function findCourses(list: Phrase[], courses: Course[]): Anchor[] {
  const byKey = new Map(courses.filter((c) => /\d/.test(c.name)).map((c) => [codeKey(c.name), c]));
  const anchors: Anchor[] = [];
  for (const p of list) {
    for (const m of p.text.matchAll(CODE)) {
      const course = byKey.get(codeKey(m[0])) ?? null;
      const number = digits(m[2]);
      if (!course && (NOT_A_CODE.test(fold(m[1])) || fold(m[1]) in MONTHS || /^(19|20)\d\d$/.test(number) || !/\d{2}/.test(m[2]))) continue;
      anchors.push({ ...part(p, m.index, m.index + m[0].length), course, code: course?.name ?? `${m[1]} ${number}${m[3]}` });
    }
  }
  // By title, for schedules without codes and codes that couldn't be read.
  const titled: Anchor[] = [];
  for (const c of courses) {
    const title = wordsOf(/\d/.test(c.name) ? c.title : `${c.title || c.name}`).filter((w) => w.length >= 4);
    if (!title.length || anchors.some((a) => a.course === c)) continue;
    const hit = list.find((p) => { const own = wordsOf(p.text); return title.every((w) => own.some((o) => editDistance(o, w, 1) <= (w.length >= 6 ? 1 : 0))); });
    if (hit) titled.push({ ...hit, course: c, code: c.name });
  }
  for (const t of titled) {
    // "ME 2?6 / Dynamics": the title tells which course the badly read code beside it is.
    const beside = anchors.find((a) => !a.course && Math.abs(middle(a) - middle(t)) < 2.2 * Math.max(a.y1 - a.y0, t.y1 - t.y0) && a.x0 < t.x1 && t.x0 - a.x1 < 12 * (a.y1 - a.y0));
    if (beside) Object.assign(beside, { course: t.course, code: t.code, doubt: true });
    else anchors.push(t);
  }
  return anchors.sort((a, b) => middle(a) - middle(b) || a.x0 - b.x0);
}

export const middle = (w: Word) => (w.y0 + w.y1) / 2;
export const overlapX = (a: Word, b: Word) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);

export interface Time extends Word { start: string; end: string | null }

const TIME = /(?<![\d:.])([01]?\d|2[0-3])\s?[:.]\s?([0-5]\d)(?![\d]|[.:]\d)(?:\s*([ap])\.?\s?m\b)?/gi;

export function findTimes(p: Phrase): Time[] {
  // Only in words that are mostly digits; same length, so places in the text stay right.
  const text = p.words.map((w) => (/\d/.test(w.text) && /[:.]/.test(w.text) ? digits(w.text) : w.text)).join(' ')
    .replace(/(?<!\d)\d{1,2}([./-])\d{1,2}\1(?:\d{4}|\d{2})(?!\d)/g, (m) => ' '.repeat(m.length));
  const found = [...text.matchAll(TIME)].map((m) => {
    let hour = Number(m[1]);
    if (m[3]) hour = (hour % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
    return { from: m.index, to: m.index + m[0].length, time: `${String(hour).padStart(2, '0')}:${m[2]}` };
  });
  const out: Time[] = [];
  for (let i = 0; i < found.length; i++) {
    const next = found[i + 1];
    const range = next && next.from - found[i].to <= 6;
    // "28:15 - 20:15": the beginning was misread, so what's left is the end.
    const broken = !range && /\d{2}\s?[:.]\s?\d{2}\s?[-–—]\s*$/.test(text.slice(0, found[i].from));
    const place = part(p, found[i].from, range ? next.to : found[i].to);
    out.push({ ...place, start: found[i].time, end: range ? next.time : null, doubt: place.doubt || broken });
    if (range) i++;
  }
  return out;
}
