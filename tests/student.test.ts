import { describe, expect, it } from 'vitest';
import { attendanceMood, attendanceOf, classHours, classesToMark, weekOfTerm } from '../src/lib/attendance';
import { classesBetween } from '../src/lib/courses';
import { weekOf } from '../src/lib/exams';
import { expandParts, DEFAULT_SCALE, gradeState, letterFor, neededFor } from '../src/lib/grades';
import { nextDue } from '../src/lib/repeat';
import { schedule, wordsOf, wordsToHide } from '../src/lib/flashcards';
import type { AcademicEvent, AttendanceMark, AttendanceRule, Course, CourseSession, SessionKind } from '../src/lib/types';

const course = { id: 1, name: 'KD 301', term_start: '2026-09-21', term_end: '2026-12-31' } as Course;
const session = (id: number, weekday: number, start_time: string, end_time: string, kind: SessionKind = 'lecture'): CourseSession =>
  ({ id, course_id: 1, weekday, start_time, end_time, kind, location: '' });
const event = (e: Partial<AcademicEvent>): AcademicEvent =>
  ({ id: 1, title: '', kind: 'holiday', start_day: '', end_day: e.start_day ?? '', start_time: null, replaces_day: null, no_classes: 1, ...e });
const day = (s: string) => new Date(`${s}T00:00`);
const rule: AttendanceRule = { course_id: 1, percent: 70, lab_percent: null, reports_count: 1, missed_before: 0 };
const mark = (d: string, status: AttendanceMark['status'], start_time = '09:00', end_time = '11:50', kind: SessionKind = 'lecture') =>
  ({ id: 0, course_id: 1, day: d, start_time, end_time, kind, status });

describe('class hours', () => {
  it.each([['09:00', '11:50', 3], ['09:00', '12:00', 3], ['13:30', '15:20', 2], ['09:00', '09:50', 1], ['09:00', '10:30', 2], ['09:00', '11:00', 2], ['08:30', '12:20', 4]])(
    '%s–%s is %d', (a, b, n) => expect(classHours(a, b)).toBe(n));
});

describe('the timetable with an academic calendar', () => {
  const thursday = session(1, 3, '09:00', '11:50');
  const monday = [session(2, 0, '09:00', '10:50'), session(3, 0, '13:00', '14:50')];
  const days = (s: CourseSession[], from: string, to: string, events: AcademicEvent[]) =>
    classesBetween(s, [course], day(from), day(to), { events, extras: [] }).map((c) => `${c.day} ${c.session.start_time}${c.makeup ? ' makeup' : ''}`);
  it('moves a holiday’s classes to the make-up day', () => {
    const events = [event({ start_day: '2026-10-28', end_day: '2026-10-29' }), event({ kind: 'makeup', start_day: '2026-10-31', replaces_day: '2026-10-29', no_classes: 0 })];
    expect(days([thursday], '2026-10-20', '2026-11-06', events)).toEqual(['2026-10-22 09:00', '2026-10-31 09:00 makeup', '2026-11-05 09:00']);
  });
  it('keeps the morning of a holiday that starts at noon', () => {
    const events = [
      event({ start_day: '2026-10-05', start_time: '12:00' }),
      event({ kind: 'makeup', start_day: '2026-10-10', replaces_day: '2026-10-05', start_time: '12:00', no_classes: 0 }),
    ];
    expect(days(monday, '2026-10-05', '2026-10-11', events)).toEqual(['2026-10-05 09:00', '2026-10-10 13:00 makeup']);
  });
});

describe('attendance', () => {
  const data = { sessions: [session(1, 3, '09:00', '11:50')], events: [event({ start_day: '2026-10-29' })], extras: [] };
  const now = new Date('2026-10-16T12:00');
  it('counts hours, days off and cancelled classes', () => {
    // 15 Thursdays from 24 Sep to 31 Dec, minus 29 Oct and one cancelled = 13 × 3 = 39 hours; 30% = 11.7.
    const [p] = attendanceOf(course, rule, data, [mark('2026-09-24', 'missed'), mark('2026-10-01', 'cancelled'), mark('2026-10-08', 'went')], now);
    expect([p.total, p.allowed, p.missed, p.left, p.went, p.unmarked.map((c) => c.day)]).toEqual([39, 11, 3, 8, 3, ['2026-10-15']]);
    expect([attendanceMood(p, 3), attendanceMood({ ...p, left: 3 }, 3), attendanceMood({ ...p, left: -1 }, 3)]).toEqual(['fine', 'close', 'over']);
  });
  it('lets medical reports count or not', () => {
    const marks = [mark('2026-09-24', 'report')];
    expect(attendanceOf(course, rule, data, marks, now)[0].missed).toBe(3);
    expect(attendanceOf(course, { ...rule, reports_count: 0 }, data, marks, now)[0].missed).toBe(0);
  });
  it('gives labs their own limit', () => {
    const withLab = { ...data, sessions: [...data.sessions, session(2, 4, '13:00', '14:50', 'lab')] };
    const parts = attendanceOf(course, { ...rule, lab_percent: 80 }, withLab, [mark('2026-09-25', 'missed', '13:00', '14:50', 'lab')], now);
    expect(parts.map((p) => [p.part, p.missed, p.total])).toEqual([['theory', 0, 42], ['lab', 2, 28]]);
    expect(parts[1].allowed).toBe(5);
  });
  it('works without term dates', () => {
    const [p] = attendanceOf({ ...course, term_start: null, term_end: null }, rule, data, [mark('2026-10-08', 'missed')], now);
    expect([p.total, p.allowed, p.missed, p.estimated]).toEqual([42, 12, 3, true]);
  });
  it('keeps answers after the timetable changes', () => {
    const moved = { ...data, sessions: [session(9, 1, '10:00', '11:50')] };
    expect(attendanceOf(course, rule, moved, [mark('2026-09-24', 'missed')], now)[0].missed).toBe(3);
  });
  it('asks only about courses that are counted', () => {
    expect(classesToMark([course], new Map(), data, [], now)).toEqual([]);
    expect(classesToMark([course], new Map([[1, rule]]), data, [], now).map((c) => c.day)).toEqual(['2026-10-15', '2026-10-08']);
  });
  it('knows the week of the semester', () => {
    expect([weekOfTerm(course, day('2026-09-21')), weekOfTerm(course, day('2026-10-11')), weekOfTerm(course, day('2026-09-01'))]).toEqual([1, 3, null]);
    expect([weekOf('Week 3 · Torsion'), weekOf('3. Hafta: Burulma'), weekOf('Hafta 12'), weekOf('Torsion 3')]).toEqual([3, 3, 12, null]);
  });
});

describe('grades', () => {
  const parts = [{ weight: 30, score: 60 }, { weight: 30, score: 80 }, { weight: 40, score: null }];
  it('says what the final needs', () => {
    expect(gradeState(parts)).toEqual({ earned: 42, scored: 60, open: 40, average: 70, best: 82 });
    expect(neededFor(parts, 60)).toBeCloseTo(45);
    expect(neededFor(parts, 90)).toBeCloseTo(120);
    expect(neededFor(parts.slice(0, 2), 60)).toBeNull();
  });
  it('knows letters and splits repeated parts', () => {
    expect([90, 89.9, 60, 12].map((n) => letterFor(n, DEFAULT_SCALE))).toEqual(['AA', 'BA', 'DD', 'FF']);
    expect(expandParts([{ name: 'Quiz', count: 3, weight: 15 }])).toEqual([1, 2, 3].map((n) => ({ name: `Quiz ${n}`, weight: 5 })));
  });
});

describe('repeating tasks', () => {
  const next = (due_at: string, repeat_rule: string, now: string, repeat_until: string | null = null) =>
    nextDue({ due_at, all_day: true, repeat_rule: repeat_rule as never, repeat_until }, new Date(`${now}T10:00`));
  it('gives the next date, skipping missed ones', () => {
    expect(next('2026-12-21', 'weekly', '2026-12-21')).toBe('2026-12-28');
    expect(next('2026-12-01', 'weekly', '2026-12-23')).toBe('2026-12-29');
    expect(next('2026-12-25', 'weekdays', '2026-12-25')).toBe('2026-12-28');
    expect(next('2027-01-31', 'monthly', '2027-01-31')).toBe('2027-02-28');
    expect(next('2026-12-21', 'weekly', '2026-12-21', '2026-12-27')).toBeNull();
  });
  it('keeps the time of day', () => {
    const at = nextDue({ due_at: new Date('2026-12-21T17:00').toISOString(), all_day: false, repeat_rule: 'daily', repeat_until: null }, new Date('2026-12-21T18:00'));
    expect(at).toBe(new Date('2026-12-22T17:00').toISOString());
  });
});

describe('flashcards', () => {
  const hidden = (s: string) => wordsToHide(s).map((i) => wordsOf(s)[i].word);
  it('hides what a sentence defines, else its key words', () => {
    expect(hidden('Torsion is the twisting of an object')).toEqual(['Torsion']);
    expect(hidden('The Nyquist rate: twice the highest frequency')).toEqual(['Nyquist', 'rate']);
    expect(hidden('Sampling below 2 kHz causes aliasing in the output')).toContain('2');
    expect(hidden('Hello')).toEqual(['Hello']);
  });
  it('spaces reviews and comes back before the exam', () => {
    const now = new Date('2026-12-01T10:00');
    const card = { interval_days: 0, ease: 2.5, reviews: 0 };
    expect(schedule(card, 'good', now, null).due_day).toBe('2026-12-02');
    expect(schedule({ ...card, interval_days: 4 }, 'good', now, null).due_day).toBe('2026-12-11');
    expect(schedule({ ...card, interval_days: 4 }, 'again', now, null)).toEqual({ interval_days: 0, ease: 2.3, due_day: '2026-12-01' });
    expect(schedule({ ...card, interval_days: 30 }, 'easy', now, day('2026-12-10')).due_day).toBe('2026-12-09');
  });
});
