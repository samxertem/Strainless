import { useState, type FormEvent } from 'react';
import { Check, CircleSlash, FileHeart, X } from 'lucide-react';
import type { AttendanceRule, AttendanceStatus, ClassOccurrence, Course } from '../../lib/types';
import { SESSION_KIND_LABELS } from '../../lib/types';
import { attendanceMood, type AttendancePart } from '../../lib/attendance';
import { formatDay } from '../../lib/dates';
import { t, tn } from '../../lib/i18n';
import { Button, FieldLabel, inputBase } from '../ui';

const ANSWERS: { status: AttendanceStatus; label: string; icon: typeof Check; on: string }[] = [
  { status: 'went', label: t('Went'), icon: Check, on: 'border-accent bg-accent-soft text-ink' },
  { status: 'missed', label: t('Missed'), icon: X, on: 'border-behind bg-behind-soft text-ink' },
  { status: 'report', label: t('Medical report'), icon: FileHeart, on: 'border-behind bg-behind-soft text-ink' },
  { status: 'cancelled', label: t('Cancelled'), icon: CircleSlash, on: 'border-muted bg-surface-2 text-ink' },
];

/** One tap per class. Pressing the chosen answer again takes it back. */
export function AnswerButtons({ value, onAnswer, compact }: {
  value: AttendanceStatus | null; onAnswer: (status: AttendanceStatus | null) => void; compact?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {ANSWERS.filter((a) => !compact || a.status !== 'report' || value === 'report').map(({ status, label, icon: Icon, on }) => (
        <button key={status} type="button" aria-pressed={value === status} onClick={() => onAnswer(value === status ? null : status)}
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors pointer-coarse:px-3 pointer-coarse:py-2 ${
            value === status ? on : 'border-line bg-surface text-muted hover:text-ink'}`}>
          <Icon size={12} /> {t(label)}
        </button>
      ))}
    </div>
  );
}

/** "Mon 21 Dec · 09:00–11:50 · Lab" */
export const classLine = (c: ClassOccurrence) =>
  [formatDay(c.start), `${c.session.start_time}–${c.session.end_time}`, t(SESSION_KIND_LABELS[c.session.kind]), c.makeup && t('Make-up class')].filter(Boolean).join(' · ');

const BAR = { fine: 'var(--accent)', close: 'var(--warn)', over: 'var(--behind)' };

export function leftText(p: AttendancePart): string {
  if (p.left < 0) return tn(-p.left, '1 hour over the limit', '{n} hours over the limit');
  if (p.left === 0) return t('No hours left to miss');
  return tn(p.left, 'You can miss 1 more hour', 'You can miss {n} more hours');
}

const PART_LABEL = { all: '', theory: t('Lectures'), lab: t('Labs') };

export function HoursMeter({ part, weeklyHours, small }: { part: AttendancePart; weeklyHours: number; small?: boolean }) {
  const mood = attendanceMood(part, weeklyHours);
  const used = part.allowed > 0 ? Math.min(100, (part.missed / part.allowed) * 100) : part.missed > 0 ? 100 : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className={small ? 'text-sm text-ink' : 'text-lg font-semibold text-ink'}>{leftText(part)}</span>
        {part.part !== 'all' && <span className="shrink-0 text-xs text-muted">{t(PART_LABEL[part.part])}</span>}
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full rounded-full transition-all" style={{ width: `${used}%`, background: BAR[mood] }} />
      </div>
      <p className="mt-1.5 text-xs text-muted">
        {t('{missed} of {allowed} hours used', { missed: part.missed, allowed: part.allowed })}
        {!small && <> · {t(part.estimated ? 'about {n} hours in a 14-week semester' : '{n} hours in the semester', { n: part.total })}</>}
      </p>
      {!small && mood === 'close' && part.left >= 0 && (
        <p className="mt-2 text-xs text-warn">{t('Getting close. Try to be there for the next ones, or ask your lecturer what counts.')}</p>
      )}
      {!small && mood === 'over' && (
        <p className="mt-2 text-xs text-behind">{t('This happens. Talk to your lecturer early; there is often a way forward.')}</p>
      )}
    </div>
  );
}

/** How much must be attended. Universities state it differently, so it's typed or confirmed, never assumed. */
export function LimitForm({ course, rule, hasLabs, onSave, onCancel, onStop }: {
  course: Course; rule: AttendanceRule | undefined; hasLabs: boolean;
  onSave: (rule: AttendanceRule) => void; onCancel?: () => void; onStop?: () => void;
}) {
  const [percent, setPercent] = useState(String(rule?.percent ?? 70));
  const [ownLab, setOwnLab] = useState(rule?.lab_percent != null);
  const [lab, setLab] = useState(String(rule?.lab_percent ?? 80));
  const [reports, setReports] = useState(rule ? rule.reports_count === 1 : true);
  const [before, setBefore] = useState(String(rule?.missed_before ?? 0));
  const valid = (v: string) => v.trim() !== '' && Number(v) >= 0 && Number(v) <= 100;
  const ok = valid(percent) && (!ownLab || valid(lab)) && Number(before) >= 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    onSave({
      course_id: course.id, percent: Number(percent), lab_percent: ownLab ? Number(lab) : null, reports_count: reports ? 1 : 0, missed_before: Number(before) || 0,
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <FieldLabel>{t('Attendance required')}</FieldLabel>
          <Percent value={percent} onChange={setPercent} />
        </div>
        {ownLab && (
          <div>
            <FieldLabel>{t('For labs')}</FieldLabel>
            <Percent value={lab} onChange={setLab} />
          </div>
        )}
        <div>
          <FieldLabel>{t('Hours already missed')}</FieldLabel>
          <input type="number" min={0} step={1} value={before} onChange={(e) => setBefore(e.target.value)} className={`${inputBase} w-24`} />
        </div>
      </div>
      {(hasLabs || ownLab) && (
        <label className="flex items-center gap-2.5 text-sm text-ink">
          <input type="checkbox" checked={ownLab} onChange={(e) => setOwnLab(e.target.checked)} className="accent-[var(--accent)]" />
          {t('Labs have their own limit')}
        </label>
      )}
      <label className="flex items-start gap-2.5 text-sm text-ink">
        <input type="checkbox" checked={reports} onChange={(e) => setReports(e.target.checked)} className="mt-1 accent-[var(--accent)]" />
        <span>
          {t('A medical report still counts as absent')}
          <span className="block text-xs text-muted">{t('This is the rule at many universities. Turn it off if yours excuses you.')}</span>
        </span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={!ok}>{rule ? t('Save') : t('Start counting')}</Button>
        {onCancel && <Button onClick={onCancel}>{t('Cancel')}</Button>}
        {onStop && <Button onClick={onStop}>{t('Stop counting')}</Button>}
      </div>
    </form>
  );
}

function Percent({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-muted">
      <input type="number" min={0} max={100} value={value} onChange={(e) => onChange(e.target.value)} className={`${inputBase} w-20`} /> %
    </span>
  );
}
