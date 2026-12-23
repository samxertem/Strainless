import { describe, expect, it } from 'vitest';
import { looksLikeTimetable, readTimetable } from '../src/lib/photoTimetable';
import type { Word } from '../src/lib/photoWords';
import type { Course } from '../src/lib/types';

const courses = [{ id: 1, name: 'EE 301', title: 'Signals' }, { id: 2, name: 'CS 210', title: 'Data Structures' }] as Course[];
type Cell = [number, number, number, number];
const put = (x: number, y: number, text: string, cell?: Cell): Word[] => {
  let at = x;
  return text.split(' ').map((t) => {
    const w: Word = { text: t, confidence: 95, x0: at, x1: at + t.length * 13, y0: y, y1: y + 28, cell: cell && { x0: cell[0], y0: cell[1], x1: cell[2], y1: cell[3] } };
    at = w.x1 + 13;
    return w;
  });
};
const short = (words: Word[]) => readTimetable(words, courses).map((c) => `${c.unsure ? '?' : ''}${c.course} ${c.weekday} ${c.start}-${c.end} ${c.kind} ${c.room}`.trim());

// Columns 300 wide from x = 200, hours 100 high from y = 100.
const column = (d: number) => 200 + d * 300;
const head = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma'].flatMap((d, i) => put(column(i) + 60, 40, d));
const hours = ['08:30', '09:25', '10:20', '11:15', '12:10', '13:05'];
const side = (list = hours) => list.flatMap((h, i) => put(20, 136 + i * 100, h));

describe('A weekly timetable in a photo', () => {
  it('with one box over several hours', () => {
    const box = (d: number, from: number, n: number): Cell => [column(d), 100 + from * 100, column(d) + 300, 100 + (from + n) * 100];
    const words = [...head, ...side(), ...put(column(0) + 30, 280, 'EE 301', box(0, 1, 3)), ...put(column(0) + 30, 315, 'M203', box(0, 1, 3)), ...put(column(3) + 30, 180, 'CS 210 Lab', box(3, 0, 2))];
    expect(short(words)).toEqual(['EE 301 0 09:25-12:10 lecture M203', 'CS 210 3 08:30-10:20 lab']);
    expect(looksLikeTimetable(readTimetable(words, courses), words)).toBe(true);
  });
  it('with the course written in every hour', () => {
    const ranges = side(['08:30-09:15', '09:25-10:10', '10:20-11:05', '11:15-12:00', '12:10-12:55', '13:05-13:50']);
    expect(short([...head, ...ranges, ...put(column(1) + 30, 130, 'CS 210'), ...put(column(1) + 30, 230, 'CS 210'), ...put(column(1) + 30, 630, 'CS 210')]))
      .toEqual(['CS 210 1 08:30-10:10 lecture', 'CS 210 1 13:05-13:50 lecture']);
  });
  it('mends an hour that breaks the rhythm', () => {
    expect(short([...head, ...side(['06:30', '00:25', ...hours.slice(2)]), ...put(column(0) + 30, 130, 'EE 301'), ...put(column(1) + 30, 230, 'CS 210')]))
      .toEqual(['EE 301 0 08:30-09:25 lecture', 'CS 210 1 09:25-10:20 lecture']);
  });
  it('as a list, also with the day as a heading', () => {
    expect(short([...put(40, 40, 'Pazartesi 09:25 - 12:00 EE 301 M203'), ...put(40, 140, 'Salı 08:30 - 10:10 CS 210 B101')])).toEqual(['EE 301 0 09:25-12:00 lecture M203', 'CS 210 1 08:30-10:10 lecture B101']);
    expect(short([...put(40, 40, 'Monday'), ...put(40, 100, '09:25 - 12:00 EE 301'), ...put(40, 160, '13:00 - 14:00 CS 210'), ...put(40, 260, 'Friday'), ...put(40, 320, '10:00 - 11:00 EE 301')]))
      .toEqual(['EE 301 0 09:25-12:00 lecture', 'CS 210 0 13:00-14:00 lecture', 'EE 301 4 10:00-11:00 lecture']);
  });
  it('isn’t seen where there is none', () => {
    const board = put(0, 0, 'EE 301 Week 3 Monday');
    expect(looksLikeTimetable(readTimetable(board, courses), board)).toBe(false);
  });
});
