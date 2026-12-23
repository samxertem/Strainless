import { describe, expect, it } from 'vitest';
import { ask, EXAMPLES, languageOf, suggestedQuestions, type AskData } from '../src/lib/ask';
import { translate } from '../src/lib/i18n';
import { DEFAULT_SCALE } from '../src/lib/grades';
import type { AcademicEvent, Category, Course, CourseFile, CourseSession, CourseTopic, GradePart, Item, StarredQuote } from '../src/lib/types';

// Wednesday, 23 December 2026, 11:00
const now = new Date('2026-12-23T11:00');
const course = (id: number, name: string, title: string, instructor = '') => ({ id, name, title, instructor, term_start: '2026-09-21', term_end: '2026-12-31' }) as Course;
const item = (id: number, title: string, category_id: number, courseName: string | null, due_at: string | null, status = 'todo', completed_at: string | null = null) =>
  ({ id, title, category_id, course: courseName, due_at, all_day: true, status, completed_at }) as Item;
const event = (id: number, kind: AcademicEvent['kind'], title: string, start_day: string, end_day = start_day, no_classes = 0): AcademicEvent =>
  ({ id, kind, title, start_day, end_day, start_time: null, replaces_day: null, no_classes });
const session = (id: number, course_id: number, weekday: number, start_time: string, end_time: string, location = ''): CourseSession => ({ id, course_id, weekday, start_time, end_time, kind: 'lecture', location });

const data: AskData = {
  now, scale: DEFAULT_SCALE,
  categoriesById: new Map([[1, { id: 1, name: 'Assignments' } as Category], [2, { id: 2, name: 'Midterms' } as Category], [3, { id: 3, name: 'Finals' } as Category]]),
  courses: [course(1, 'EE 301', 'Signals and Systems', 'Ada Yılmaz'), course(2, 'CE 477', 'Data Science'), course(3, 'ME 208', 'Mechanics of Materials')],
  items: [
    item(1, 'Homework 4', 1, 'EE 301', '2026-12-25'), item(2, 'Project report', 1, 'CE 477', '2027-01-02'), item(3, 'Final exam', 3, 'EE 301', '2027-01-06'),
    item(4, 'Homework 2', 1, 'CE 477', '2026-12-20'), item(5, 'Internship reply', 1, null, null, 'waiting'), item(6, 'Quiz 2', 1, 'ME 208', '2026-12-21', 'done', '2026-12-21T10:00:00Z'),
  ],
  sessions: [session(1, 1, 2, '13:00', '14:50', 'M203'), session(2, 2, 3, '09:00', '11:50', 'B101'), session(3, 3, 4, '09:00', '10:50')],
  events: [
    event(1, 'holiday', 'New year’s day', '2027-01-01', '2027-01-01', 1), event(2, 'withdrawal', 'Course withdrawal', '2026-11-23', '2026-12-28'),
    event(3, 'term_end', 'Last day of courses', '2026-12-31'), event(4, 'finals', 'Final exams', '2027-01-04', '2027-01-13'), event(5, 'term_start', 'First day of courses', '2027-02-15'),
  ],
  extras: [], marks: [{ id: 1, course_id: 1, day: '2026-10-07', start_time: '13:00', end_time: '14:50', kind: 'lecture', status: 'missed' }],
  rules: [{ course_id: 1, percent: 70, lab_percent: null, reports_count: 1, missed_before: 0 }],
  topics: [{ id: 1, course_id: 1, title: 'Week 3 · Fourier series', status: 'done' } as CourseTopic, { id: 2, course_id: 1, title: 'Week 4 · Sampling', status: 'todo' } as CourseTopic],
  files: [{ id: 7, course_id: 1, topic_id: 1, original_name: 'EE301-w3.pdf' } as CourseFile],
  starred: [{ id: 9, file_ref: 'course_file:7', quote: 'Every periodic signal is a sum of sines.', course_id: 1, course_name: 'EE 301', file_name: 'EE301-w3.pdf', created_at: '2026-12-22T10:00:00Z' } as StarredQuote],
  grades: [{ id: 1, course_id: 1, name: 'Midterm', weight: 40, score: 55 } as GradePart, { id: 2, course_id: 1, name: 'Final', weight: 60, score: null } as GradePart],
};
const q = (text: string) => ask(text, data, 'en');

describe('Ask understands', () => {
  it.each([
    // the user's own examples
    ['bu hafta neyim var?', 'agenda'], ['when is my next exam?', 'next_exam'], ["EE 301'de kaç saat devamsızlık hakkım kaldı?", 'absence'], ['what did I star in week 3?', 'starred'],
    // English
    ['what have i got this week', 'agenda'], ['whats on tomorrow', 'agenda'], ['do I have anything on friday?', 'agenda'], ['this week?', 'agenda'], ['next clas', 'next_class'],
    ['where is my next class', 'next_class'], ['which classes do I have tomorrow', 'classes'], ['what lectures are on monday', 'classes'], ['how many hours can I still miss in signals', 'absence'], ['can i skip ee301', 'absence'],
    ['what is due this week', 'deadlines'], ['what homework do i have', 'deadlines'], ['deadlines next week', 'deadlines'], ['anything overdue?', 'overdue'], ['show the slides for week 3 of ee301', 'files'],
    ['when is the next holiday', 'holiday'], ['when is the withdrawal deadline', 'withdrawal'], ['when do classes end', 'term_end'], ['when are the finals', 'finals_week'], ['what do i need on the final to pass ee 301', 'grade'], ['what do i need on the final in ee301 for BB', 'grade'], ['when is the final of ee301', 'next_exam'],
    ['who teaches signals', 'lecturer'], ['what am i waiting for', 'waiting'], ['what did i finish this week', 'finished'], ['which week are we in', 'week'], ['which topics are on my next exam', 'topics'], ['hi', 'hello'], ['thanks!', 'thanks'],
    // Turkish, also without Turkish letters and with slips
    ['yarın ne var', 'agenda'], ['bugun ne yapacagim', 'agenda'], ['cuma günü dersim var mı', 'classes'], ['yarin hangi derslerim var', 'classes'], ['sıradaki dersim ne zaman', 'next_class'], ['bir sonraki sinavim ne zaman', 'next_exam'],
    ['EE301 finali ne zaman', 'next_exam'], ['ee301 devamsizligim ne kadar', 'absence'], ['kaç saat kaçırabilirim', 'absence'], ['bu hafta hangi ödevler var', 'deadlines'], ['teslim tarihi yaklasan odevlerim', 'deadlines'], ['geciken işlerim neler', 'overdue'],
    ['tatil ne zaman', 'holiday'], ['dersten çekilme ne zamana kadar', 'withdrawal'], ['dersler ne zaman bitiyor', 'term_end'], ['finaller ne zaman', 'finals_week'], ['finalden kaç almam lazım', 'grade'], ['EE 301 den BB için kaç almam gerekiyor', 'grade'],
    ['signals dersinin hocası kim', 'lecturer'], ['kaçıncı haftadayız', 'week'], ['3. haftada neleri yıldızladım', 'starred'], ['ee 301 slaytları 3. hafta', 'files'], ['merhaba', 'hello'], ['bekleyen işlerim', 'waiting'], ['devamsizlik hakim ne kadar kaldi', 'absence'],
  ])('%s → %s', (text, intent) => expect(q(text).intent).toBe(intent));

  it.each(['what is the weather this week', 'who won the match', 'write my essay about signals', 'bana bir şiir yaz', 'bu hafta hava nasıl', 'asdf qwer', '2+2', 'kedim nerede uyuyor', '?'])(
    'says so when it doesn’t: %s', (text) => {
      const a = q(text);
      expect([a.understood, a.sources.length, a.suggestions.length]).toEqual([false, 0, 3]);
    });
});

describe('Ask answers', () => {
  const text = (s: string) => q(s).text;
  const labels = (s: string) => q(s).sources.map((x) => x.label);
  it('correctly', () => {
    expect(text('what do I have this week?')).toBe('This week: 1 thing due and 3 classes.');
    expect(labels('what do I have this week?')).toEqual(['Homework 4', 'EE 301', 'CE 477', 'ME 208']);
    expect(text('yarın ne var')).toBe('Yarın: 1 ders.');
    expect(text('when is my next exam?')).toBe('EE 301 Final exam is in 14 days: Wed 6 Jan.');
    expect(text('next class')).toBe('EE 301, today at 13:00, in M203.');
    expect(text("EE 301'de kaç saat devamsızlık hakkım kaldı?")).toBe('EE 301: 7 saat daha devamsızlık hakkın var.');
    expect(text('what did I star in week 3?')).toBe('Week 3: 1 starred line.');
    expect(text('what do I need on the final to pass ee301')).toBe('EE 301: 63.4 on Final for 60 (to pass).');
    expect(text('EE 301 AA için kaç almam lazım')).toBe('EE 301: 90 (AA) artık mümkün değil; en fazla 82 olabilir.');
    expect(text('when is the withdrawal deadline')).toBe('Course withdrawal is open until Mon 28 Dec.');
    expect(text('tatil ne zaman')).toContain('9 gün sonra');
    expect(text('do I have classes on 1 january')).toBe('No classes fri 1 jan: New year’s day.');
    expect(text('kaçıncı haftadayız')).toBe('Dönemin 14. haftasındayız.');
    expect(labels('anything overdue?')).toEqual(['Homework 2']);
    expect(labels('EE 301 ödevleri')).toEqual(['Homework 4', 'Final exam']);
    expect(text('when is the CE 999 exam')).toBe('I can’t find a course called CE 999.');
  });
  it('about the exams themselves when the calendar has no exam period', () => {
    const without = { ...data, events: [] };
    expect(ask('when are the finals', without, 'en').text).toBe('EE 301 Final exam is in 14 days: Wed 6 Jan.');
    expect(text('when is my final')).toBe('EE 301 Final exam is in 14 days: Wed 6 Jan.');
    expect(ask('finaller ne zaman', without, 'tr').intent).toBe('next_exam');
  });
  it('in the language of the question', () => {
    expect([languageOf('bu hafta neyim var', 'en'), languageOf('what is due', 'tr'), languageOf('EE 301', 'tr'), languageOf('final exam', 'tr')]).toEqual(['tr', 'en', 'tr', 'en']);
  });
  it('offers only questions it understands', () => {
    for (const lang of ['en', 'tr'] as const) for (const s of suggestedQuestions(data, lang)) expect([s, ask(s, data, lang).understood]).toEqual([s, true]);
  });
});

describe('Every question the app offers', () => {
  const offered = Object.entries(EXAMPLES).flatMap(([intent, key]) => (['en', 'tr'] as const).map((lang) => [translate(lang, key), intent, lang] as const));
  it.each(offered)('is understood: %s → %s', (text, intent, lang) => {
    const a = ask(text, data, lang);
    expect([a.understood, a.intent]).toEqual([true, intent]);
  });
});
