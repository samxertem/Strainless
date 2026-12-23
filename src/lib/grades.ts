// The grade calculator: "what do I need on the final?"

import type { GradePart } from './types';
import { db } from './db';

export interface GradeState {
  /** Points already earned toward the 100. */
  earned: number;
  /** Weight of the parts that have a score, and of those still to come. */
  scored: number;
  open: number;
  /** Average so far, over the scored parts only; null before the first score. */
  average: number | null;
  /** The best and worst total still possible. */
  best: number;
}

export function gradeState(parts: Pick<GradePart, 'weight' | 'score'>[]): GradeState {
  const done = parts.filter((p) => p.score !== null);
  const earned = done.reduce((n, p) => n + (p.weight * p.score!) / 100, 0);
  const scored = done.reduce((n, p) => n + p.weight, 0);
  const open = parts.filter((p) => p.score === null).reduce((n, p) => n + p.weight, 0);
  return { earned, scored, open, average: scored > 0 ? (earned / scored) * 100 : null, best: earned + open };
}

/** The average needed on everything still open to end at `target`. Null when nothing is open. */
export function neededFor(parts: Pick<GradePart, 'weight' | 'score'>[], target: number): number | null {
  const { earned, open } = gradeState(parts);
  return open > 0 ? ((target - earned) / open) * 100 : null;
}

export interface GradeStep {
  letter: string;
  from: number;
}

/** The common Turkish scale (also İEÜ's); editable, since every university has its own. */
export const DEFAULT_SCALE: GradeStep[] = [
  { letter: 'AA', from: 90 }, { letter: 'BA', from: 85 }, { letter: 'BB', from: 80 }, { letter: 'CB', from: 75 },
  { letter: 'CC', from: 70 }, { letter: 'DC', from: 65 }, { letter: 'DD', from: 60 }, { letter: 'FD', from: 50 }, { letter: 'FF', from: 0 },
];

export const letterFor = (total: number, scale: GradeStep[]): string =>
  [...scale].sort((a, b) => b.from - a.from).find((s) => total >= s.from - 1e-9)?.letter ?? '';

/** "3 quizzes, 15% together" → three parts of 5%, so each can get its own score. */
export function expandParts(found: { name: string; count: number; weight: number }[]): { name: string; weight: number }[] {
  return found.flatMap((p) => (p.count > 1 && p.count <= 15
    ? Array.from({ length: p.count }, (_, i) => ({ name: `${p.name} ${i + 1}`, weight: Math.round((p.weight / p.count) * 100) / 100 }))
    : [{ name: p.name, weight: p.weight }]));
}

export const listGradeParts = async (courseId: number) =>
  (await db()).select<GradePart[]>('SELECT * FROM grade_parts WHERE course_id = $1 ORDER BY sort_order, id', [courseId]);
export const listAllGradeParts = async () => (await db()).select<GradePart[]>('SELECT * FROM grade_parts ORDER BY course_id, sort_order, id');

export async function addGradeParts(courseId: number, parts: { name: string; weight: number }[]): Promise<void> {
  const d = await db();
  for (const p of parts) {
    await d.execute(
      `INSERT INTO grade_parts (course_id, name, weight, sort_order)
       VALUES ($1, $2, $3, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM grade_parts WHERE course_id = $1))`,
      [courseId, p.name, p.weight],
    );
  }
}
export async function updateGradePart(id: number, patch: Partial<Pick<GradePart, 'name' | 'weight' | 'score'>>): Promise<void> {
  const d = await db();
  if (patch.name !== undefined) await d.execute('UPDATE grade_parts SET name = $1 WHERE id = $2', [patch.name, id]);
  if (patch.weight !== undefined) await d.execute('UPDATE grade_parts SET weight = $1 WHERE id = $2', [patch.weight, id]);
  if (patch.score !== undefined) await d.execute('UPDATE grade_parts SET score = $1 WHERE id = $2', [patch.score, id]);
}
export const deleteGradePart = async (id: number) => (await db()).execute('DELETE FROM grade_parts WHERE id = $1', [id]);
