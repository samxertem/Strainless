import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Pencil } from 'lucide-react';
import type { Flashcard, StarredQuote } from '../lib/types';
import { editCard, saveReview, schedule, wordsOf, wordsToHide, type CardAnswer } from '../lib/flashcards';
import { dayDiff } from '../lib/dates';
import { t, tn } from '../lib/i18n';
import { EmptyState } from './EmptyState';
import { Button, Modal, inputClass } from './ui';
import { errorText } from '../lib/errors';

export interface StudyCard {
  quote: StarredQuote;
  card: Flashcard;
}

interface Props {
  title: string;
  cards: StudyCard[];
  examDay: Date | null;
  now: Date;
  onOpenQuote: (q: StarredQuote) => void;
  onClose: () => void;
  onError: (message: string) => void;
}

const clean = (q: StarredQuote) => q.quote.replace(/\s+/g, ' ').trim();
const hiddenOf = (card: Flashcard, text: string): number[] => {
  if (card.hidden_words) {
    try {
      const own = (JSON.parse(card.hidden_words) as number[]).filter((n) => n < wordsOf(text).length);
      if (own.length) return own;
    } catch { /* fall back to the app's choice */ }
  }
  return wordsToHide(text);
};

const ANSWERS: { answer: CardAnswer; label: string }[] = [
  { answer: 'again', label: t('Not yet') }, { answer: 'good', label: t('Knew it') }, { answer: 'easy', label: t('Easy') },
];

/** One card at a time. A card that wasn't known comes back at the end of the same round. */
export function FlashcardSession({ title, cards, examDay, now, onOpenQuote, onClose, onError }: Props) {
  const [queue, setQueue] = useState(cards);
  const [shown, setShown] = useState(false);
  const [editing, setEditing] = useState(false);
  const [known, setKnown] = useState(0);
  const current = queue[0];
  const text = current ? clean(current.quote) : '';
  const hidden = useMemo(() => (current ? hiddenOf(current.card, text) : []), [current, text]);

  const answer = (a: CardAnswer) => {
    const next = schedule(current.card, a, now, examDay);
    saveReview(current.card, next).catch((e) => onError(errorText(e)));
    const card = { ...current.card, ...next, reviews: current.card.reviews + 1 };
    setQueue((q) => (a === 'again' ? [...q.slice(1), { ...q[0], card }] : q.slice(1)));
    if (a !== 'again') setKnown((n) => n + 1);
    setShown(false);
  };
  const change = (patch: Partial<Pick<Flashcard, 'question' | 'hidden_words' | 'skipped'>>) => {
    editCard(current.quote.id, patch).catch((e) => onError(errorText(e)));
    setQueue((q) => (patch.skipped ? q.slice(1) : [{ ...q[0], card: { ...q[0].card, ...patch } }, ...q.slice(1)]));
    setEditing(false);
    setShown(false);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!current || editing || (e.target instanceof HTMLElement && e.target.closest('input,textarea'))) return;
      if (!shown && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); setShown(true); }
      else if (shown && ['1', '2', '3'].includes(e.key)) answer(ANSWERS[Number(e.key) - 1].answer);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const inDays = (a: CardAnswer) => {
    if (a === 'again') return t('again soon');
    const days = dayDiff(now, new Date(`${schedule(current.card, a, now, examDay).due_day}T00:00`));
    return tn(days, 'tomorrow', 'in {n} days');
  };

  return (
    <Modal title={title} onClose={onClose} width="w-[600px]">
      {!current ? (
        <EmptyState pose="happy" text={known ? tn(known, 'That was the last one. 1 card done.', 'That was the last one. {n} cards done.') : t('No cards left here.')}>
          <Button variant="primary" onClick={onClose}>{t('Done')}</Button>
        </EmptyState>
      ) : editing ? (
        <EditCard key={current.quote.id} text={text} card={current.card} hidden={hidden} onSave={change} onCancel={() => setEditing(false)} />
      ) : (
        <div className="p-6 max-md:p-4">
          <div className="mb-4 flex items-center justify-between text-xs text-muted">
            <span>{tn(queue.length, '1 left', '{n} left')}</span>
            <span className="max-w-[60%] truncate">{current.quote.file_name}</span>
          </div>
          <div className="flex min-h-44 flex-col justify-center rounded-2xl border border-line bg-surface px-6 py-6 max-md:px-4">
            {current.card.question ? (
              <>
                <p className="text-lg text-ink">{current.card.question}</p>
                {shown && <p className="mt-4 border-t border-line pt-4 font-serif text-[17px] leading-relaxed text-ink">{text}</p>}
              </>
            ) : <Blanked text={text} hidden={hidden} shown={shown} />}
          </div>
          {shown ? (
            <div className="mt-4 grid grid-cols-3 gap-2">
              {ANSWERS.map(({ answer: a, label }) => (
                <button key={a} type="button" onClick={() => answer(a)}
                  className="rounded-xl border border-line bg-surface px-2 py-2.5 text-center hover:border-accent/60 hover:bg-accent-soft">
                  <span className="block text-sm font-medium text-ink">{t(label)}</span>
                  <span className="block text-[11px] text-muted">{inDays(a)}</span>
                </button>
              ))}
            </div>
          ) : (
            <button type="button" onClick={() => setShown(true)} className="mt-4 w-full rounded-xl bg-accent py-3 text-sm font-medium text-surface">{t('Show the answer')}</button>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-muted">
            <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1 hover:text-ink"><Pencil size={11} /> {t('Change this card')}</button>
            <button type="button" onClick={() => onOpenQuote(current.quote)} className="inline-flex items-center gap-1 hover:text-ink"><ExternalLink size={11} /> {t('Show in the file')}</button>
            <button type="button" onClick={() => change({ skipped: 1 })} className="ml-auto hover:text-ink">{t('Don’t ask this one')}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Blanked({ text, hidden, shown }: { text: string; hidden: number[]; shown: boolean }) {
  const words = wordsOf(text);
  const parts: React.ReactNode[] = [];
  let at = 0;
  words.forEach((w, i) => {
    parts.push(text.slice(at, w.at));
    parts.push(hidden.includes(i)
      ? shown ? <mark key={i} className="rounded bg-accent-soft px-0.5 font-semibold text-ink">{w.word}</mark>
        : <span key={i} aria-label={t('hidden word')} className="rounded border-b-2 border-muted/60 bg-surface-2 text-transparent select-none">{w.word}</span>
      : w.word);
    at = w.at + w.word.length;
  });
  parts.push(text.slice(at));
  return <p className="font-serif text-[17px] leading-relaxed text-ink">{parts}</p>;
}

function EditCard({ text, card, hidden, onSave, onCancel }: {
  text: string; card: Flashcard; hidden: number[];
  onSave: (patch: Partial<Pick<Flashcard, 'question' | 'hidden_words'>>) => void; onCancel: () => void;
}) {
  const [picked, setPicked] = useState(new Set(hidden));
  const [question, setQuestion] = useState(card.question ?? '');
  const flip = (i: number) => setPicked((s) => { const n = new Set(s); if (!n.delete(i)) n.add(i); return n; });
  return (
    <div className="space-y-5 p-6 max-md:p-4">
      <div>
        <p className="mb-2 text-sm text-ink">{t('Tap the words to hide.')}</p>
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-line bg-surface p-3 font-serif">
          {wordsOf(text).map((w, i) => (
            <button key={i} type="button" aria-pressed={picked.has(i)} onClick={() => flip(i)}
              className={`rounded px-1.5 py-0.5 text-[15px] pointer-coarse:py-1.5 ${picked.has(i) ? 'bg-accent text-surface' : 'text-ink hover:bg-surface-2'}`}>{w.word}</button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-2 text-sm text-ink">{t('Or ask a question instead, with the line as the answer.')}</p>
        <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={t('What is…?')} className={inputClass} />
      </div>
      <div className="flex gap-2">
        <Button variant="primary" disabled={!question.trim() && picked.size === 0}
          onClick={() => onSave({ question: question.trim() || null, hidden_words: JSON.stringify([...picked].sort((a, b) => a - b)) })}>{t('Save')}</Button>
        <Button onClick={onCancel}>{t('Cancel')}</Button>
      </div>
    </div>
  );
}
