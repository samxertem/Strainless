import { describe, expect, it } from 'vitest';
import { looksLikeSyllabus, readSyllabus, topicTitles } from '../src/lib/syllabus';

const FORM = `COURSE INTRODUCTION AND APPLICATION INFORMATION
Course Name\tApplied Kite Design
Code\tKD 301
Semester\tFALL
Theory\t3
(hour/week)
Application/Lab\t2
(hour/week)
Course\tDr. Öğr. Üyesi Deniz Rüzgâr (https://example.edu/rp1)
Lecturer(s)
WEEKLY SUBJECTS AND RELATED PREPARATION STUDIES
Week Subjects\tRequired Materials\tLearning
Outcome
1\tIntroduction\tChapter 1. A. B.\tLO1
\t\tKites, 5th Edition
2\tSpars, joints and combining\tChapter 2\tLO1
\ttechniques\tKites, 5th Edition
3\tRüzgâr yükleri\t-\tLO2
4\tMidterm Exam\t-
5\tReview of the Semester\t-
6\tFinal Exam\t-
Course\tKites, 5th Edition
EVALUATION SYSTEM
Semester Activities\tNumber Weighting LO1 LO2
Quizzes / Studio Critiques\t3\t15\tX\tX
Midterm\t1\t35\tX
Final Exam\t1\t50\tX
Total\t5\t100
ECTS / WORKLOAD TABLE
Theoretical Course Hours\t16\t3\t48`;

describe('readSyllabus', () => {
  const s = readSyllabus(FORM);
  it('reads the course and its hours', () => {
    expect([s.code, s.title, s.lecturer, s.theoryHours, s.labHours]).toEqual(['KD 301', 'Applied Kite Design', 'Dr. Öğr. Üyesi Deniz Rüzgâr', 3, 2]);
  });
  it('reads topics, joins wrapped ones and leaves exam weeks out', () => {
    expect(topicTitles(s.weeks)).toEqual([
      'Week 1 · Introduction', 'Week 2 · Spars, joints and combining techniques', 'Week 3 · Rüzgâr yükleri', 'Week 5 · Review of the Semester',
    ]);
    expect(s.weeks.filter((w) => w.exam).map((w) => [w.week, w.exam])).toEqual([[4, 'midterm'], [6, 'final']]);
  });
  it('reads the grading table', () => {
    expect(s.grading).toEqual([
      { name: 'Quizzes / Studio Critiques', count: 3, weight: 15 }, { name: 'Midterm', count: 1, weight: 35 }, { name: 'Final Exam', count: 1, weight: 50 },
    ]);
  });
  it('finds no attendance rule where there is none', () => expect(s.attendance).toEqual([]));
  it('recognises syllabi', () => {
    expect(looksLikeSyllabus(FORM)).toBe(true);
    expect(looksLikeSyllabus('Homework 3\nDue 12 November 2026. Solve the problems.')).toBe(false);
  });
  it('reads free-form syllabi', () => {
    const f = readSyllabus('KD 301 Syllabus\nWeek 1: Intro\nWeek 2: Wind\n3. Hafta - İpler\nMidterm: 12 November 2026, 14:00\nMidterm: 30%, Project 20%, Final exam: 50%');
    expect(f.weeks.map((w) => w.subject)).toEqual(['Intro', 'Wind', 'İpler']);
    expect(f.grading.map((g) => g.weight)).toEqual([30, 20, 50]);
    expect(f.exams).toEqual([{ name: 'Midterm', day: '2026-11-12', time: '14:00' }]);
  });
});

describe('attendance rules', () => {
  const rule = (t: string) => readSyllabus(t).attendance.map((r) => [r.part, r.percent]);
  it.each([
    ['Students must attend at least 70% of the classes.', [['all', 70]]],
    ['70% attendance is required.', [['all', 70]]],
    ["Derslere %70 devam zorunludur.", [['all', 70]]],
    ["Devamsızlık sınırı %30'dur.", [['all', 70]]],
    ['You may miss at most 20% of the lab sessions.', [['lab', 80]]],
    ['Attendance: at least 70% of lectures and 80% of labs is mandatory.', [['theory', 70], ['lab', 80]]],
    ['Teorik derslere en az %70, uygulamalara en az %80 devam zorunludur.', [['theory', 70], ['lab', 80]]],
    ['Students whose absences exceed 30% fail the course.', [['all', 70]]],
    ['Attendance 10%', []],
    ['The final exam counts 40% and must be taken.', []],
  ])('%s', (text, expected) => expect(rule(text)).toEqual(expected));
});
