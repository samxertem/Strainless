import { useState, type FormEvent } from 'react';
import { FileSearch, Pencil, Plus, Trash2 } from 'lucide-react';
import type { AttendanceStatus, ClassOccurrence, Course, CourseSession, SchoolData, SessionKind } from '../../lib/types';
import { SESSION_KIND_LABELS } from '../../lib/types';
import * as att from '../../lib/attendance';
import { toDateInput } from '../../lib/dates';
import { t, tn } from '../../lib/i18n';
import { Button, FieldLabel, inputBase } from '../ui';
import { AnswerButtons, HoursMeter, LimitForm, classLine } from './parts';
import { errorText } from '../../lib/errors';

interface Props {
  course: Course;
  sessions: CourseSession[];
  school: SchoolData;
  now: Date;
  onEditCourse: () => void;
  onReadSyllabus: () => void;
  onChanged: () => void;
  onError: (message: string) => void;
}

const FIRST_SHOWN = 8;
const UPCOMING = 4;

export function AttendanceTab({ course, sessions, school, now, onEditCourse, onReadSyllabus, onChanged, onError }: Props) {
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const rule = school.rules.get(course.id);
  const data = { sessions, ...school };
  const own = sessions.filter((s) => s.course_id === course.id);
  const hasLabs = own.some((s) => s.kind === 'lab');
  const act = (op: Promise<unknown>) => void op.catch((e) => onError(errorText(e))).finally(onChanged);

  if (!rule) {
    return (
      <div className="max-w-xl rounded-2xl border border-line bg-surface p-5 max-md:p-4">
        <h2 className="text-[15px] font-semibold text-ink">{t('Keep track of your absences')}</h2>
        <p className="mt-1 mb-5 text-sm text-muted">
          {t('Tell Strainless how much of {course} you have to attend. It works out how many hours you can miss and asks you once after each class.', { course: course.name })}
        </p>
        <LimitForm course={course} rule={undefined} hasLabs={hasLabs} onSave={(r) => act(att.saveRule(r))} />
        <button type="button" onClick={onReadSyllabus} className="mt-4 inline-flex items-center gap-1.5 text-sm text-accent hover:underline">
          <FileSearch size={14} /> {t('Look for the limit in a syllabus…')}
        </button>
      </div>
    );
  }

  const parts = att.attendanceOf(course, rule, data, school.marks, now);
  const weekly = (part: string) => own.filter((s) => part === 'all' || (part === 'lab') === (s.kind === 'lab'))
    .reduce((n, s) => n + att.classHours(s.start_time, s.end_time), 0);
  const marks = new Map(school.marks.filter((m) => m.course_id === course.id).map((m) => [att.markKey(m.course_id, m.day, m.start_time), m]));
  const { classes } = att.classesOfTerm(course, data, school.marks, now);
  const started = classes.filter((c) => c.start <= now).reverse();
  const upcoming = classes.filter((c) => c.start > now).slice(0, UPCOMING);
  const extrasById = new Map(school.extras.map((x) => [x.id, x]));

  const row = (c: ClassOccurrence, future: boolean) => {
    const status = marks.get(att.keyOf(c))?.status ?? null;
    const extra = c.session.id < 0 ? extrasById.get(-c.session.id) : undefined;
    const answer = (s: AttendanceStatus | null) => act(att.setMark(c, s));
    return (
      <li key={att.keyOf(c)} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
        <span className={`min-w-0 flex-1 basis-56 text-sm ${status === 'cancelled' ? 'text-muted line-through' : 'text-ink'}`}>{classLine(c)}</span>
        {future ? (
          <button type="button" onClick={() => answer(status === 'cancelled' ? null : 'cancelled')} className="text-xs text-muted hover:text-ink">
            {status === 'cancelled' ? t('It’s on after all') : t('It’s cancelled')}
          </button>
        ) : <AnswerButtons value={status} onAnswer={answer} />}
        {extra && (
          <button type="button" onClick={() => act(att.deleteExtraClass(extra))} title={t('Remove this class')}
            className="rounded-md p-1.5 text-muted hover:bg-danger-soft hover:text-danger"><Trash2 size={13} /></button>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-line bg-surface p-5 max-md:p-4">
        {editing ? (
          <LimitForm course={course} rule={rule} hasLabs={hasLabs} onCancel={() => setEditing(false)}
            onSave={(r) => { setEditing(false); act(att.saveRule(r)); }}
            onStop={() => { setEditing(false); act(att.deleteRule(course.id)); }} />
        ) : (
          <>
            <div className={parts.length > 1 ? 'grid grid-cols-2 gap-6 max-md:grid-cols-1' : ''}>
              {parts.map((p) => <HoursMeter key={p.part} part={p} weeklyHours={weekly(p.part)} />)}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <span>
                {t('{n}% attendance required', { n: rule.percent })}
                {rule.lab_percent !== null && <>, {t('{n}% for labs', { n: rule.lab_percent })}</>}
                {rule.missed_before > 0 && <> · {tn(rule.missed_before, '1 hour from before', '{n} hours from before')}</>}
              </span>
              <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1 text-accent hover:underline"><Pencil size={11} /> {t('Change')}</button>
            </div>
            {own.length === 0 ? <Hint text={t('Add the weekly class times so hours can be counted.')} onClick={onEditCourse} />
              : (!course.term_start || !course.term_end) && <Hint text={t('Add when classes start and end for an exact number of hours.')} onClick={onEditCourse} />}
          </>
        )}
      </div>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-ink">{t('Classes')}</h2>
          <button type="button" onClick={() => setAdding((v) => !v)} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
            <Plus size={12} /> {t('Add a make-up class')}
          </button>
        </div>
        {adding && <MakeupForm course={course} own={own} now={now} onCancel={() => setAdding(false)}
          onAdd={(x) => { setAdding(false); act(att.addExtraClass(x)); }} />}
        {started.length === 0 && upcoming.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{t('No classes yet. They appear here as the semester goes on.')}</p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
            {(showAll ? started : started.slice(0, FIRST_SHOWN)).map((c) => row(c, false))}
          </ul>
        )}
        {!showAll && started.length > FIRST_SHOWN && (
          <button type="button" onClick={() => setShowAll(true)} className="mt-2 text-xs text-muted hover:text-ink">{t('Show all {n} classes', { n: started.length })}</button>
        )}
      </section>

      {upcoming.length > 0 && (
        <section>
          <h2 className="mb-2 text-[13px] font-semibold text-ink">{t('Coming up')}</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">{upcoming.map((c) => row(c, true))}</ul>
        </section>
      )}
    </div>
  );
}

function Hint({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="mt-3 block w-full rounded-lg bg-accent-soft px-3 py-2 text-left text-xs text-ink">
      {text} <span className="font-medium text-accent">{t('Edit course')}</span>
    </button>
  );
}

function MakeupForm({ course, own, now, onAdd, onCancel }: {
  course: Course; own: CourseSession[]; now: Date; onAdd: (x: Parameters<typeof att.addExtraClass>[0]) => void; onCancel: () => void;
}) {
  const [day, setDay] = useState(toDateInput(now));
  const [start, setStart] = useState(own[0]?.start_time ?? '09:30');
  const [end, setEnd] = useState(own[0]?.end_time ?? '11:20');
  const [kind, setKind] = useState<SessionKind>(own[0]?.kind ?? 'lecture');
  const [room, setRoom] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (day && end > start) onAdd({ course_id: course.id, day, start_time: start, end_time: end, kind, location: room });
  };
  return (
    <form onSubmit={submit} className="mb-3 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4">
      <div><FieldLabel>{t('Day')}</FieldLabel><input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={inputBase} /></div>
      <div><FieldLabel>{t('From')}</FieldLabel><input type="time" value={start} onChange={(e) => setStart(e.target.value)} className={inputBase} /></div>
      <div><FieldLabel>{t('To')}</FieldLabel><input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className={inputBase} /></div>
      <div>
        <FieldLabel>{t('Kind')}</FieldLabel>
        <select value={kind} onChange={(e) => setKind(e.target.value as SessionKind)} className={inputBase}>
          {(Object.keys(SESSION_KIND_LABELS) as SessionKind[]).map((k) => <option key={k} value={k}>{t(SESSION_KIND_LABELS[k])}</option>)}
        </select>
      </div>
      <div><FieldLabel>{t('Room')}</FieldLabel><input value={room} onChange={(e) => setRoom(e.target.value)} className={`${inputBase} w-28`} /></div>
      <Button type="submit" variant="primary" disabled={!day || end <= start}>{t('Add')}</Button>
      <Button onClick={onCancel}>{t('Cancel')}</Button>
    </form>
  );
}
