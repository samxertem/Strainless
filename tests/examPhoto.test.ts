import { describe, expect, it } from 'vitest';
import { looksLikeSchedule, readExams } from '../src/lib/examPhoto';
import { mergeReadings, type Word } from '../src/lib/photoWords';
import type { Course } from '../src/lib/types';

const course = (id: number, name: string, title: string) => ({ id, name, title }) as Course;
const courses = [course(1, 'EE 301', 'Signals and Systems'), course(2, 'CS 210', 'Veri Yapıları'), course(3, 'ME 204', 'Termodinamik')];
const now = new Date('2026-12-23T14:00');

/** Text at a place, split into words 14 px a letter. */
const put = (x: number, y: number, text: string, confidence = 95, h = 30): Word[] => {
  let at = x;
  return text.split(' ').map((t) => {
    const w = { text: t, confidence, x0: at, x1: at + t.length * 14, y0: y, y1: y + h };
    at = w.x1 + 14;
    return w;
  });
};
const short = (words: Word[], when = now) => readExams(words, courses, when).map((e) => [e.unsure ? '?' : '', e.course, e.kind, e.day, e.start, e.end, e.room].join('|'));

describe('An exam schedule in a photo', () => {
  const card = (y: number, day: string, weekday: string, code: string, title: string, time: string) =>
    [...put(100, y, day), ...put(80, y + 40, weekday, 90, 20), ...put(300, y, code), ...put(300, y + 45, title), ...put(900, y + 20, time)];
  const header = [...put(80, 20, 'Final Sınavlarım'), ...put(80, 80, '4 sınav · 6-12 Ocak 2027')];
  it('as cards with the day in a badge', () => {
    const words = [...header, ...card(200, '6', 'ÇARŞAMBA', 'EE 301', 'Sinyaller', '18:15 - 20:15'), ...card(350, 'l1', 'PAZARTESİ', 'CS 2l0', 'Veri Yapıları', '09:00 – 11:00'), ...card(500, '12', 'SALI', 'CE 490', 'Görüntü İşleme', '09:00 - 10:50'),
      ...put(200, 700, 'FENG 497 ve SE 320 final programında yer almıyor'), ...put(300, 760, 'Ocak 2027 · Final Sınav Programı')];
    expect(short(words)).toEqual(['|EE 301|final|2027-01-06|18:15|20:15|', '|CS 210|final|2027-01-11|09:00|11:00|', '|CE 490|final|2027-01-12|09:00|10:50|']);
    expect(readExams(words, courses, now).map((e) => e.known)).toEqual([true, true, false]);
  });
  it('finds the day from its weekday, and doubts a day that contradicts it', () => {
    const words = [...header, ...card(200, '', 'ÇARSAMBA', 'EE 301', 'Sinyaller', '18:15'), ...card(350, '7', 'CUMARTESİ', 'CS 210', 'Veri Yapıları', '09:00')];
    expect(short(words)).toEqual(['|EE 301|final|2027-01-06|18:15||', '?|CS 210|final|2027-01-07|09:00||']);
  });
  it('leaves the day open when it can’t be known', () => {
    expect(short([...header, ...card(200, '6', 'ÇARŞAMBA', 'EE 301', 'Sinyaller', '18:15'), ...put(300, 350, 'CS 210'), ...put(900, 370, '09:00')])[1]).toBe('?|CS 210|final|2027-01-06|09:00||');
    expect(short([...put(80, 20, 'Final'), ...put(300, 200, 'CS 210'), ...put(900, 200, '09:00')])).toEqual(['?|CS 210|final||09:00||']);
  });
  it('as a table with row numbers, dots in times and rooms', () => {
    const row = (y: number, n: string, code: string, date: string, time: string, room: string) => [...put(20, y, n), ...put(100, y, code), ...put(400, y, date), ...put(700, y, time), ...put(1000, y, room)];
    expect(short([...put(100, 20, '2026-2027 GÜZ ARA SINAV PROGRAMI'), ...row(120, '1', 'EE 301', '09.11.2026', '13.30-15.00', 'M203'), ...row(220, '2', 'CS 210', '10.11.2026', '16:00', 'C 305')], new Date('2026-10-20T10:00')))
      .toEqual(['|EE 301|midterm|2026-11-09|13:30|15:00|M203', '|CS 210|midterm|2026-11-10|16:00||C 305']);
  });
  it('as a timetable with the days across', () => {
    const words = [...put(60, 20, 'Final Programı 2027'), ...put(300, 120, '4 Ocak Pazartesi'), ...put(620, 120, '5 Ocak Salı'), ...put(20, 260, '09:00-11:00'), ...put(300, 250, 'EE 301'), ...put(620, 250, 'CS 210'), ...put(20, 400, '13:00-15:00'), ...put(620, 390, 'ME 204')];
    expect(short(words)).toEqual(['|EE 301|final|2027-01-04|09:00|11:00|', '|CS 210|final|2027-01-05|09:00|11:00|', '|ME 204|final|2027-01-05|13:00|15:00|']);
  });
  it('with a day over each group, and as sentences in English', () => {
    expect(short([...put(40, 20, 'VİZE HAFTASI'), ...put(40, 110, '9 Kasım 2026 Pazartesi'), ...put(90, 200, '09:00 EE 301'), ...put(90, 290, '13:30 CS 210'), ...put(40, 380, '11 Kasım 2026 Çarşamba'), ...put(90, 470, '10:00 ME 204')], new Date('2026-10-20T10:00')))
      .toEqual(['|EE 301|midterm|2026-11-09|09:00||', '|CS 210|midterm|2026-11-09|13:30||', '|ME 204|midterm|2026-11-11|10:00||']);
    expect(short([...put(40, 20, 'EE 301 midterm - Mon 9 Nov 2026, 4:00 PM'), ...put(40, 110, 'CS 210 Quiz 2 - 18 November, 10:00')], new Date('2026-10-20T10:00')))
      .toEqual(['|EE 301|midterm|2026-11-09|16:00||', '|CS 210|quiz|2026-11-18|10:00||']);
  });
  it('knows a course by its title when the code is unreadable', () => {
    expect(short([...header, ...card(200, '6', 'ÇARŞAMBA', 'ME 2?4', 'Termodinamik', '18:15')])[0]).toMatch(/\|ME 204\|final\|2027-01-06\|18:15/);
  });
  it('keeps the surer of two readings and marks numbers they disagree on', () => {
    const merged = mergeReadings(put(0, 0, 'EE 301', 60), [...put(0, 0, 'EE 307', 90), ...put(300, 0, '09:00')]);
    expect(merged.map((w) => [w.text, Boolean(w.doubt)])).toEqual([['EE', false], ['307', true], ['09:00', false]]);
  });
  it('isn’t seen in photos of a board or a page', () => {
    for (const words of [put(0, 0, 'EE 301 Week 3'), [...put(0, 0, 'Fourier series'), ...put(0, 80, 'x = 12 09:00')], put(0, 0, 'EE 301 chapters 4 and 5, page 120')]) {
      expect(looksLikeSchedule(readExams(words, courses, now))).toBe(false);
    }
  });
});
