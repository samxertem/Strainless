import { describe, expect, it } from 'vitest';
import { docxLines } from '../src/lib/documentText';
import { fileAway, namePattern, readDue, weekInName, type FilingContext } from '../src/lib/filing';
import type { Course, CourseTopic } from '../src/lib/types';

const course = (id: number, name: string, title: string, instructor = '') => ({ id, name, title, instructor }) as Course;
const topic = (id: number, course_id: number, title: string) => ({ id, course_id, title, sort_order: id }) as CourseTopic;
const ctx: FilingContext = {
  courses: [course(1, 'EE 301', 'Signals and Systems', 'Prof. Dr. Ada Yılmaz'), course(2, 'ME 208', 'Mechanics of Materials'), course(3, 'CE 477', 'Data Science')],
  topics: [
    topic(11, 1, 'Week 1 · Introduction'), topic(12, 1, 'Week 2 · Convolution'), topic(13, 1, 'Week 3 · Fourier series'),
    topic(21, 2, 'Week 5 · Torsion'), topic(22, 2, 'Week 6 · Bending'), topic(23, 2, 'Week 7 · Bending'), topic(31, 3, 'Week 9 · Clustering'),
  ],
  files: [{ course_id: 3, name: 'DS_slides_01.pdf' }], memory: new Map(), now: new Date('2026-12-23T10:00'),
};
const file = (name: string, text = '') => {
  const f = fileAway(name, text, text, ctx);
  return { ...f, course: f.courses[0]?.courseId ?? null };
};

describe('smart upload', () => {
  it('files slides under the right course and week', () => {
    expect(file('EE301 Week 3.pdf')).toMatchObject({ kind: 'library', course: 1, topicId: 13, sure: true });
    expect(file('ee-301_hafta02.pptx')).toMatchObject({ course: 1, topicId: 12, sure: true });
    expect(file('slides.pdf', 'EE 301 Signals and Systems\nWeek 2\nConvolution')).toMatchObject({ course: 1, topicId: 12, sure: true });
    expect(file('Lecture 5.pdf', 'ME 208\nTorsion of circular shafts')).toMatchObject({ course: 2, topicId: 21, sure: true });
    expect(file('ME208 bending.pdf')).toMatchObject({ course: 2, topicId: 22 });
  });
  it('asks when it isn’t sure', () => {
    expect(file('notes.pdf', 'Some notes')).toMatchObject({ kind: 'library', course: null, sure: false });
    expect(file('torsion.pdf').sure).toBe(false);
    expect(file('torsion.pdf').course).toBe(2);
    expect(file('EE301 and ME208.pdf').sure).toBe(false);
  });
  it('does not mistake longer codes', () => expect(file('EE3012 notes.pdf').course).toBeNull());
  it('makes tasks from homework, but asks first', () => {
    expect(file('CE477_HW3.pdf', 'CE 477 Data Science\nHomework 3\nDue: 12.01.2027, 23:59')).toMatchObject({
      kind: 'homework', course: 3, sure: false, task: { title: 'Homework 3', due: { day: '2027-01-12', time: '23:59' } },
    });
    expect(file('CE477 HW3 solutions.pdf').kind).toBe('library');
  });
  it('knows personal documents, syllabi and calendars', () => {
    expect(file('Deniz_CV_2026.pdf')).toMatchObject({ kind: 'document', sure: true });
    expect(file('transkript.pdf').kind).toBe('document');
    expect(file('EE 301 Syllabus.pdf', 'COURSE INTRODUCTION AND APPLICATION INFORMATION\nCode\tEE 301')).toMatchObject({ kind: 'syllabus', course: 1, sure: true });
    expect(file('KD 101 Syllabus.pdf', 'COURSE INTRODUCTION AND APPLICATION INFORMATION\nCourse Name\tKites\nCode\tKD 101').newCourse).toEqual({ code: 'KD 101', title: 'Kites' });
    expect(file('Akademik Takvim.pdf').kind).toBe('calendar');
    expect(file('IMG_2031.jpg').kind).toBe('photo');
  });
  it('learns from corrections and from files already there', () => {
    expect(namePattern('Lecture_04 (1).pdf')).toBe('lecture');
    expect(fileAway('KK-notlar-07.pdf', '', '', { ...ctx, memory: new Map([[namePattern('KK-notlar-03.pdf'), 2]]) })).toMatchObject({ sure: true, courses: [{ courseId: 2 }] });
    expect(fileAway('scan 9.pdf', '', '', { ...ctx, memory: new Map([['scan', null]]) }).kind).toBe('document');
    expect(file('DS_slides_02.pdf').course).toBe(3);
  });
  it('reads due dates', () => {
    const due = (s: string) => readDue(s, ctx.now);
    expect(due('Son teslim tarihi: 5 Ocak 2027 saat 17:00')).toEqual({ day: '2027-01-05', time: '17:00' });
    expect(due('Due 9 January')).toEqual({ day: '2027-01-09', time: null });
    expect(due('Deadline\n09.01.2027')).toEqual({ day: '2027-01-09', time: null });
    expect(due('Published 1 December 2026')).toBeNull();
  });
  it('reads week numbers from names', () => {
    expect(weekInName('W03_intro.pdf')).toEqual({ week: 3, sure: true });
    expect(weekInName('lec4.pdf')).toEqual({ week: 4, sure: false });
    expect(weekInName('report 2026.pdf')).toBeNull();
  });
  it('reads Word files', () => {
    const p = (s: string) => `<w:p><w:r><w:t xml:space="preserve">${s}</w:t></w:r></w:p>`;
    const cell = (s: string) => `<w:tc>${p(s)}</w:tc>`;
    expect(docxLines(`<w:body>${p('R&amp;D')}<w:tbl><w:tr>${cell('Code')}${cell('EE 301')}</w:tr></w:tbl><w:p/>${p('End')}</w:body>`)).toEqual(['R&D', 'Code\tEE 301', 'End']);
  });
});
