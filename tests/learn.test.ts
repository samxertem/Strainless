import { describe, expect, it } from 'vitest';
import { courseTitle, pathOf, sameName } from '../src/lib/learn';

describe('IEU Learn', () => {
  it('takes the course out of a heading', () => {
    expect(courseTitle('2026-1 EE 301 Signals and Systems 1')).toEqual({ code: 'EE 301', title: 'Signals and Systems' });
    expect(courseTitle(' 2026-2  FENG 497\n Multidisciplinary Project 4 ')).toEqual({ code: 'FENG 497', title: 'Multidisciplinary Project' });
    expect(courseTitle('Library orientation')).toEqual({ code: 'Library orientation', title: '' });
  });
  it('only follows addresses to the student pages and uploads', () => {
    expect(pathOf('https://learn.ieu.edu.tr/student/courses/1/resources/2/download')).toBe('/student/courses/1/resources/2/download');
    expect(pathOf('/uploads/editor-files/a.docx')).toBe('/uploads/editor-files/a.docx');
    expect(pathOf('https://youtube.com/watch')).toBeNull();
    expect(pathOf('javascript:void(0)')).toBeNull();
  });
  it('knows a copy by its name, and a new version from an old one', () => {
    expect(sameName('Lecture 3 (1).pdf')).toBe(sameName('lecture_3.PDF'));
    expect(sameName('Lecture 3 v2.pdf')).not.toBe(sameName('Lecture 3 v3.pdf'));
    expect(sameName('Lecture 3.pdf')).not.toBe(sameName('Lecture 3.pptx'));
  });
});
