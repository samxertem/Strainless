import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FileSearch, Plus, Trash2 } from 'lucide-react';
import type { Course, GradePart } from '../../lib/types';
import * as grades from '../../lib/grades';
import { t } from '../../lib/i18n';
import { Button, FieldLabel, inputBase } from '../ui';
import { errorText } from '../../lib/errors';

interface Props {
  course: Course;
  scale: grades.GradeStep[];
  onScale: (scale: grades.GradeStep[] | null) => void;
  refreshKey: number;
  onReadSyllabus: () => void;
  onError: (message: string) => void;
}

const number = (text: string): number | null => {
  const n = Number(text.replace(',', '.'));
  return text.trim() === '' || Number.isNaN(n) ? null : n;
};
const show = (n: number) => String(Math.round(n * 10) / 10);

export function GradesTab({ course, scale, onScale, refreshKey, onReadSyllabus, onError }: Props) {
  const [parts, setParts] = useState<GradePart[] | null>(null);
  const [goal, setGoal] = useState<string | null>(null);
  const [editScale, setEditScale] = useState(false);

  const load = useCallback(() => grades.listGradeParts(course.id).then(setParts, (e) => onError(errorText(e))), [course.id, onError]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  const act = (op: Promise<unknown>) => void op.catch((e) => onError(errorText(e))).finally(load);

  if (!parts) return null;
  const state = grades.gradeState(parts);
  const weight = parts.reduce((n, p) => n + p.weight, 0);
  const steps = [...scale].sort((a, b) => b.from - a.from);
  const reachable = steps.filter((s) => s.from > 0);
  const target = reachable.find((s) => s.letter === goal) ?? reachable.find((s) => s.from <= state.best) ?? reachable[0];
  const need = target ? grades.neededFor(parts, target.from) : null;
  const open = parts.filter((p) => p.score === null);
  const openName = open.length === 1 ? open[0].name : t('what’s left');

  return (
    <div className="max-w-2xl space-y-6">
      {parts.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-5">
          <h2 className="text-[15px] font-semibold text-ink">{t('What do I need on the final?')}</h2>
          <p className="mt-1 mb-4 text-sm text-muted">{t('Add what the grade is made of, with its share in percent. Fill in scores as they come, and Strainless works out the rest.')}</p>
          <Button onClick={onReadSyllabus}><FileSearch size={14} /> {t('Read it from the syllabus…')}</Button>
        </div>
      ) : (
        <div className="rounded-2xl border border-line bg-surface p-5 max-md:p-4">
          {state.open > 0 && target ? (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted">
                {t('I’d like')}
                {reachable.map((s) => (
                  <button key={s.letter} type="button" onClick={() => setGoal(s.letter)}
                    className={`rounded-full border px-2.5 py-0.5 text-xs pointer-coarse:py-1.5 ${s.letter === target.letter ? 'border-accent/50 bg-accent-soft font-medium text-ink' : 'border-line text-muted hover:text-ink'}`}>
                    {s.letter}
                  </button>
                ))}
              </div>
              <p className="text-lg font-semibold text-ink">
                {need! <= 0 ? t('You already have {goal}, whatever happens next.', { goal: target.letter })
                  : need! > 100 ? t('{goal} is out of reach now. The most you can get is {best}.', { goal: target.letter, best: `${show(state.best)} (${grades.letterFor(state.best, scale)})` })
                  : t('{need} on {part} for {goal}', { need: Math.ceil(need! - 1e-9), part: openName, goal: target.letter })}
              </p>
              {open.length > 1 && need! > 0 && need! <= 100 && <p className="mt-1 text-xs text-muted">{t('On average over: {list}', { list: open.map((p) => p.name).join(', ') })}</p>}
            </>
          ) : (
            <p className="text-lg font-semibold text-ink">{show(state.earned)} · {grades.letterFor(state.earned, scale)}</p>
          )}
          {state.average !== null && state.open > 0 && (
            <p className="mt-2 text-xs text-muted">{t('Your average so far is {n}, with {done}% of the course graded.', { n: show(state.average), done: show(state.scored) })}</p>
          )}
          {Math.abs(weight - 100) > 0.5 && <p className="mt-2 text-xs text-warn">{t('The parts add up to {n}%, not 100%. Check the syllabus.', { n: show(weight) })}</p>}
        </div>
      )}

      {parts.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="grid grid-cols-[1fr_5.5rem_5.5rem_2rem] gap-2 border-b border-line px-3 py-2 text-[11px] font-medium tracking-wide text-muted uppercase">
            <span>{t('Part')}</span><span>{t('Share %')}</span><span>{t('Score')}</span><span />
          </div>
          {parts.map((p) => <PartRow key={p.id} part={p} onSave={(patch) => act(grades.updateGradePart(p.id, patch))} onDelete={() => act(grades.deleteGradePart(p.id))} />)}
        </div>
      )}
      <AddPart onAdd={(name, w) => act(grades.addGradeParts(course.id, [{ name, weight: w }]))} />

      <div>
        <button type="button" onClick={() => setEditScale((v) => !v)} className="text-xs text-muted hover:text-ink">
          {editScale ? t('Hide the letter grades') : t('Letter grades different at your university?')}
        </button>
        {editScale && <ScaleEditor scale={steps} onSave={onScale} />}
      </div>
    </div>
  );
}

/** Saves a field when leaving it, so a half-typed number never changes the result. */
function PartRow({ part, onSave, onDelete }: { part: GradePart; onSave: (p: Partial<Pick<GradePart, 'name' | 'weight' | 'score'>>) => void; onDelete: () => void }) {
  const [name, setName] = useState(part.name);
  const [weight, setWeight] = useState(String(part.weight));
  const [score, setScore] = useState(part.score === null ? '' : String(part.score));
  const saveScore = () => {
    const n = number(score);
    if (n !== null && (n < 0 || n > 200)) return setScore(part.score === null ? '' : String(part.score));
    if (n !== part.score) onSave({ score: n });
  };
  const saveWeight = () => {
    const n = number(weight);
    if (n === null || n < 0 || n > 100) return setWeight(String(part.weight));
    if (n !== part.weight) onSave({ weight: n });
  };
  const enter = (e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && e.currentTarget.blur();
  return (
    <div className="grid grid-cols-[1fr_5.5rem_5.5rem_2rem] items-center gap-2 border-b border-line px-3 py-1.5 last:border-b-0">
      <input value={name} aria-label={t('Part')} onChange={(e) => setName(e.target.value)} onKeyDown={enter}
        onBlur={() => (name.trim() ? name.trim() !== part.name && onSave({ name: name.trim() }) : setName(part.name))}
        className="min-w-0 bg-transparent text-sm text-ink outline-none" />
      <input value={weight} aria-label={t('Share %')} inputMode="decimal" onChange={(e) => setWeight(e.target.value)} onBlur={saveWeight} onKeyDown={enter} className={`${inputBase} w-full`} />
      <input value={score} aria-label={t('Score')} inputMode="decimal" placeholder="–" onChange={(e) => setScore(e.target.value)} onBlur={saveScore} onKeyDown={enter} className={`${inputBase} w-full`} />
      <button type="button" onClick={onDelete} title={t('Remove')} className="rounded-md p-1.5 text-muted hover:bg-danger-soft hover:text-danger"><Trash2 size={13} /></button>
    </div>
  );
}

function AddPart({ onAdd }: { onAdd: (name: string, weight: number) => void }) {
  const [name, setName] = useState('');
  const [weight, setWeight] = useState('');
  const w = number(weight);
  const ok = name.trim() !== '' && w !== null && w >= 0 && w <= 100;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    onAdd(name.trim(), w!);
    setName('');
    setWeight('');
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Midterm, project, lab…')} className={`${inputBase} min-w-0 flex-1 basis-40`} />
      <input value={weight} onChange={(e) => setWeight(e.target.value)} inputMode="decimal" placeholder="%" className={`${inputBase} w-20`} />
      <Button type="submit" disabled={!ok}><Plus size={14} /> {t('Add')}</Button>
    </form>
  );
}

function ScaleEditor({ scale, onSave }: { scale: grades.GradeStep[]; onSave: (scale: grades.GradeStep[] | null) => void }) {
  const [rows, setRows] = useState(() => scale.map((s) => ({ letter: s.letter, from: String(s.from) })));
  const parsed = rows.map((r) => ({ letter: r.letter.trim(), from: number(r.from) })).filter((r): r is grades.GradeStep => r.letter !== '' && r.from !== null);
  return (
    <div className="mt-3 rounded-xl border border-line bg-surface p-4">
      <FieldLabel>{t('Letter and the score it starts from')}</FieldLabel>
      <div className="flex flex-wrap gap-2">
        {rows.map((r, i) => (
          <span key={i} className="inline-flex items-center gap-1">
            <input value={r.letter} aria-label={t('Letter')} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, letter: e.target.value } : x)))} className={`${inputBase} w-14`} />
            <input value={r.from} aria-label={t('From')} inputMode="decimal" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} className={`${inputBase} w-16`} />
          </span>
        ))}
        <button type="button" onClick={() => setRows([...rows, { letter: '', from: '' }])} title={t('Add')} className="rounded-md p-1.5 text-muted hover:bg-surface-2"><Plus size={14} /></button>
      </div>
      <div className="mt-3 flex gap-2">
        <Button variant="primary" disabled={parsed.length < 2} onClick={() => onSave(parsed)}>{t('Save')}</Button>
        <Button onClick={() => { setRows(grades.DEFAULT_SCALE.map((s) => ({ letter: s.letter, from: String(s.from) }))); onSave(null); }}>{t('Use the usual one')}</Button>
      </div>
    </div>
  );
}
