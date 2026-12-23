// Flashcards made from starred lines. A card shows the line with its key words hidden (or a
// question the user typed) and comes back after a growing number of days.

import type { Flashcard } from './types';
import { db, nowIso } from './db';
import { addDays, toDateInput } from './dates';
import { fold } from './textMatch';

export type CardAnswer = 'again' | 'good' | 'easy';

const SMALL_WORDS = new Set(
  ('a an the and or of to in on at by for with from is are was were be been it its this that these those as if then than not no can will may ' +
   've veya ile bir bu su o da de ki icin gibi olarak olan ise ya her daha en cok ne nasil').split(' '),
);

/** Words with where they are, so spacing and punctuation survive when some are hidden. */
export const wordsOf = (text: string): { word: string; at: number }[] =>
  [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’_.-]*[\p{L}\p{N}]|[\p{L}\p{N}]/gu)].map((m) => ({ word: m[0], at: m.index }));

/**
 * Words worth asking for. "Torsion is the twisting of an object" asks for "Torsion": the thing a
 * sentence defines. Otherwise numbers and the longest words, about one in six.
 */
export function wordsToHide(text: string): number[] {
  const all = wordsOf(text);
  if (all.length < 3) return all.length ? [all.length - 1] : [];
  const defined = all.findIndex((w, i) => i > 0 && i <= 5 && (/^(is|are|means|refers|denotes|describes|states)$/.test(fold(w.word)) || /^\s*[:=–—]/.test(text.slice(all[i - 1].at + all[i - 1].word.length))));
  const before = defined > 0 ? all.slice(0, defined).map((_, i) => i).filter((i) => !SMALL_WORDS.has(fold(all[i].word))) : [];
  if (before.length && before.length <= 4) return before;
  const scored = all
    .map((w, i) => ({ i, score: SMALL_WORDS.has(fold(w.word)) ? 0 : /\d/.test(w.word) ? 9 : w.word.length }))
    .filter((w) => w.score >= 4)
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const picked = scored.slice(0, Math.min(4, Math.max(1, Math.round(all.length / 6)))).map((w) => w.i);
  return (picked.length ? picked : [all.length - 1]).sort((a, b) => a - b);
}

export interface Schedule {
  interval_days: number;
  ease: number;
  due_day: string;
}

/**
 * When to show a card again. `examDay` pulls cards forward, so every card is seen once
 * more before the exam however well it is known.
 */
export function schedule(card: Pick<Flashcard, 'interval_days' | 'ease' | 'reviews'>, answer: CardAnswer, now: Date, examDay: Date | null): Schedule {
  let { interval_days: interval, ease } = card;
  if (answer === 'again') {
    ease = Math.max(1.3, ease - 0.2);
    interval = 0;
  } else if (interval < 1) interval = answer === 'easy' ? 3 : 1;
  else {
    if (answer === 'easy') ease = Math.min(3, ease + 0.1);
    interval = Math.min(180, Math.max(interval + 1, Math.round(interval * ease * (answer === 'easy' ? 1.3 : 1))));
  }
  let due = addDays(now, Math.round(interval));
  if (examDay && examDay > now && due >= examDay) {
    const dayBefore = addDays(examDay, -1);
    due = toDateInput(dayBefore) > toDateInput(now) ? dayBefore : addDays(now, 1);
  }
  return { interval_days: interval, ease, due_day: toDateInput(due) };
}

export const listFlashcards = async () => (await db()).select<Flashcard[]>('SELECT * FROM flashcards');

const upsert = async (annotationId: number, columns: Partial<Omit<Flashcard, 'annotation_id'>>) => {
  const d = await db();
  await d.execute('INSERT OR IGNORE INTO flashcards (annotation_id) VALUES ($1)', [annotationId]);
  // Column names come from the type above, never from input.
  for (const [column, value] of Object.entries(columns)) {
    await d.execute(`UPDATE flashcards SET ${column} = $1, updated_at = $2 WHERE annotation_id = $3`, [value, nowIso(), annotationId]);
  }
};

export const saveReview = (card: Flashcard, next: Schedule) => upsert(card.annotation_id, { ...next, reviews: card.reviews + 1 });
export const editCard = (annotationId: number, patch: Partial<Pick<Flashcard, 'question' | 'hidden_words' | 'skipped'>>) => upsert(annotationId, patch);

export const newCard = (annotationId: number): Flashcard => ({
  annotation_id: annotationId, question: null, hidden_words: null, skipped: 0, due_day: null, interval_days: 0, ease: 2.5, reviews: 0,
});
