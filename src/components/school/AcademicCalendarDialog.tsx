import { useMemo, useState, type FormEvent } from 'react';
import { ClipboardPaste, FileUp, Plus, Trash2 } from 'lucide-react';
import type { AcademicEvent, Course, SchoolData } from '../../lib/types';
import { DEFAULT_KINDS, likelyProgramme, likelySection, readAcademicCalendar, type CalendarSection } from '../../lib/academicCalendar';
import { addEvent, addEvents, deleteEvent, type EventFields } from '../../lib/attendance';
import { updateCourse } from '../../lib/courses';
import { formatDay, toDateInput } from '../../lib/dates';
import { t, tn } from '../../lib/i18n';
import { showNotice } from '../../lib/notice';
import { pickDocument } from '../../lib/pickDocument';
import { Button, FieldLabel, Modal, inputBase, inputClass } from '../ui';
import { errorText } from '../../lib/errors';

interface Props {
  school: SchoolData;
  courses: Course[];
  now: Date;
  /** Text of a calendar that was just added, to go straight to the check list. */
  initialText?: string;
  onChanged: () => void;
  onClose: () => void;
}

export const EVENT_LABELS: Record<AcademicEvent['kind'], string> = {
  term_start: t('Classes start'), term_end: t('Classes end'), holiday: t('Holiday'), makeup: t('Make-up day'), midterms: t('Midterms'), finals: t('Finals'),
  add_drop: t('Add/drop'), withdrawal: t('Withdrawal'), other: t('Other'),
};
const TERMS = { fall: t('Fall'), spring: t('Spring'), summer: t('Summer') };

const day = (key: string) => formatDay(new Date(`${key}T00:00`));
export const eventDays = (e: { start_day: string; end_day: string }) => (e.start_day === e.end_day ? day(e.start_day) : `${day(e.start_day)} – ${day(e.end_day)}`);

export function AcademicCalendarDialog({ school, courses, now, initialText, onChanged, onClose }: Props) {
  const [step, setStep] = useState<'list' | 'import' | 'check'>(initialText ? 'check' : school.events.length ? 'list' : 'import');
  const [text, setText] = useState(initialText ?? '');
  const [error, setError] = useState<string | null>(null);

  const attempt = async (op: () => Promise<void>) => {
    setError(null);
    try {
      await op();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Modal title={t('Academic calendar')} onClose={onClose} width="w-[680px]">
      <div className="p-5 max-md:p-4">
        {step === 'list' && (
          <EventList events={school.events} now={now} onImport={() => { setText(''); setStep('import'); }}
            onDelete={(id) => void attempt(async () => { await deleteEvent(id); onChanged(); })}
            onAdd={(e) => void attempt(async () => { await addEvent(e); onChanged(); })} />
        )}

        {step === 'import' && (
          <div>
            <p className="mb-4 text-sm text-muted">
              {t('Holidays, exam weeks and deadlines, from your university’s calendar. Choose the PDF or Word file, or copy the whole calendar page and paste it here. You check everything before it’s saved.')}
            </p>
            <Button onClick={() => void attempt(async () => {
              const picked = await pickDocument(t('Choose the academic calendar'));
              if (!picked) return;
              setText(picked.text.calendar);
              setStep('check');
            })}><FileUp size={14} /> {t('Choose a file…')}</Button>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} placeholder={t('…or paste the calendar here')}
              className={`${inputClass} mt-4 resize-y`} />
            <div className="mt-3 flex gap-2">
              <Button variant="primary" disabled={!text.trim()} onClick={() => setStep('check')}><ClipboardPaste size={14} /> {t('Read it')}</Button>
              {school.events.length > 0 && <Button onClick={() => setStep('list')}>{t('Back')}</Button>}
            </div>
          </div>
        )}

        {step === 'check' && (
          <CheckList text={text} courses={courses} now={now} onBack={() => setStep('import')}
            onSave={(events, dates) => void attempt(async () => {
              const ids = await addEvents(events);
              if (dates) {
                for (const c of courses) {
                  await updateCourse(c, { ...c, term_start: dates.start ?? c.term_start, term_end: dates.end ?? c.term_end });
                }
              }
              onChanged();
              showNotice(ids.length ? tn(ids.length, 'Added 1 date to your calendar.', 'Added {n} dates to your calendar.') : t('These dates were already in your calendar.'));
              onClose();
            })} />
        )}
        {error && <p className="mt-4 text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  );
}

function CheckList({ text, courses, now, onSave, onBack }: {
  text: string; courses: Course[]; now: Date; onBack: () => void;
  onSave: (events: EventFields[], dates: { start: string | null; end: string | null } | null) => void;
}) {
  const sections = useMemo(() => readAcademicCalendar(text), [text]);
  const programmes = [...new Set(sections.map((s) => s.programme))];
  const today = toDateInput(now);
  const [programme, setProgramme] = useState(() => likelyProgramme(sections));
  const [section, setSection] = useState<CalendarSection | null>(() => likelySection(sections, likelyProgramme(sections), today));
  const [flipped, setFlipped] = useState<Set<number>>(new Set()); // rows changed from their default
  const start = section?.entries.find((e) => e.kind === 'term_start')?.start ?? null;
  const end = section?.entries.find((e) => e.kind === 'term_end')?.end ?? null;
  const [useDates, setUseDates] = useState(true);

  if (sections.length === 0) {
    return (
      <div>
        <p className="mb-4 text-sm text-ink">{t('I couldn’t find any dates in this. Copy the whole table from the calendar page, dates included, and paste it.')}</p>
        <Button onClick={onBack}>{t('Back')}</Button>
      </div>
    );
  }

  const choose = (s: CalendarSection | null) => { setSection(s); setFlipped(new Set()); };
  const ticked = (i: number) => DEFAULT_KINDS.includes(section!.entries[i].kind) !== flipped.has(i);
  const chosen = section?.entries.filter((_, i) => ticked(i)) ?? [];
  const termName = (s: CalendarSection) => {
    const year = s.entries[0].start.slice(0, 4);
    return s.term ? `${t(TERMS[s.term])} ${year}` : year;
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-3">
        {programmes.length > 1 && (
          <div className="min-w-0 flex-1 basis-64">
            <FieldLabel>{t('Your programme')}</FieldLabel>
            <select value={programme} className={inputClass} onChange={(e) => {
              setProgramme(e.target.value);
              choose(likelySection(sections, e.target.value, today));
            }}>
              {programmes.map((p) => <option key={p} value={p}>{p || t('All programmes')}</option>)}
            </select>
          </div>
        )}
        {sections.length > 1 && (
          <div>
            <FieldLabel>{t('Semester')}</FieldLabel>
            <select value={section ? sections.indexOf(section) : ''} onChange={(e) => choose(sections[Number(e.target.value)])} className={inputClass}>
              {sections.map((s, i) => s.programme === programme && <option key={i} value={i}>{termName(s)}</option>)}
            </select>
          </div>
        )}
      </div>

      <p className="mb-2 text-xs text-muted">{t('Tick what you want in your calendar. Classes on days off aren’t shown or counted.')}</p>
      <div className="max-h-[42vh] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface">
        {section?.entries.map((e, i) => (
          <label key={i} className="flex items-start gap-3 px-3 py-2 text-sm hover:bg-surface-2">
            <input type="checkbox" checked={ticked(i)} className="mt-1 accent-[var(--accent)]"
              onChange={() => setFlipped((s) => { const n = new Set(s); if (!n.delete(i)) n.add(i); return n; })} />
            <span className="min-w-0 flex-1">
              <span className="block text-ink">{e.title}</span>
              <span className="text-xs text-muted">
                {eventDays({ start_day: e.start, end_day: e.end })}
                {e.noClasses && <> · {e.startTime ? t('no classes after {time}', { time: e.startTime }) : t('no classes')}</>}
                {e.replaces && <> · {t('classes of {day}', { day: day(e.replaces) })}</>}
              </span>
            </span>
            <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">{t(EVENT_LABELS[e.kind])}</span>
          </label>
        ))}
      </div>

      {(start || end) && courses.length > 0 && (
        <label className="mt-4 flex items-start gap-2.5 rounded-lg bg-accent-soft px-3 py-2.5 text-sm text-ink">
          <input type="checkbox" checked={useDates} onChange={(e) => setUseDates(e.target.checked)} className="mt-1 accent-[var(--accent)]" />
          <span>
            {t('Use {start} – {end} as the semester of all my courses', { start: start ? day(start) : '…', end: end ? day(end) : '…' })}
            <span className="block text-xs text-muted">{courses.map((c) => c.name).join(', ')}</span>
          </span>
        </label>
      )}

      <div className="mt-4 flex gap-2">
        <Button variant="primary" disabled={chosen.length === 0} onClick={() => onSave(chosen.map((e) => ({
          title: e.title, kind: e.kind, start_day: e.start, end_day: e.end, start_time: e.startTime, replaces_day: e.replaces, no_classes: e.noClasses ? 1 : 0,
        })), useDates && (start || end) && courses.length ? { start, end } : null)}>
          {tn(chosen.length, 'Add 1 date', 'Add {n} dates')}
        </Button>
        <Button onClick={onBack}>{t('Back')}</Button>
      </div>
    </div>
  );
}

function EventList({ events, now, onImport, onDelete, onAdd }: {
  events: AcademicEvent[]; now: Date; onImport: () => void; onDelete: (id: number) => void; onAdd: (e: EventFields) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const today = toDateInput(now);
  const past = events.filter((e) => e.end_day < today);
  const shown = showPast ? events : events.filter((e) => e.end_day >= today);
  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        <Button onClick={onImport}><FileUp size={14} /> {t('Read a calendar…')}</Button>
        <Button onClick={() => setAdding((v) => !v)}><Plus size={14} /> {t('Add a date')}</Button>
      </div>
      {adding && <EventForm now={now} onAdd={(e) => { setAdding(false); onAdd(e); }} />}
      {shown.length === 0 && <p className="py-4 text-center text-sm text-muted">{t('Nothing coming up.')}</p>}
      {shown.length > 0 && (
        <ul className="max-h-[50vh] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface">
          {shown.map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block text-ink">{e.title}</span>
                <span className="text-xs text-muted">{eventDays(e)} · {t(EVENT_LABELS[e.kind])}{e.no_classes ? ` · ${t('no classes')}` : ''}</span>
              </span>
              <button type="button" onClick={() => onDelete(e.id)} title={t('Remove')} className="rounded-md p-1.5 text-muted hover:bg-danger-soft hover:text-danger">
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {past.length > 0 && !showPast && (
        <button type="button" onClick={() => setShowPast(true)} className="mt-2 text-xs text-muted hover:text-ink">{t('Show {n} past dates', { n: past.length })}</button>
      )}
    </div>
  );
}

function EventForm({ now, onAdd }: { now: Date; onAdd: (e: EventFields) => void }) {
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<AcademicEvent['kind']>('holiday');
  const [start, setStart] = useState(toDateInput(now));
  const [end, setEnd] = useState('');
  const [replaces, setReplaces] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const last = end && end >= start ? end : start;
    onAdd({
      title: title.trim() || t(EVENT_LABELS[kind]), kind, start_day: start, end_day: last, start_time: null,
      replaces_day: kind === 'makeup' ? replaces || null : null, no_classes: kind === 'holiday' ? 1 : 0,
    });
  };
  return (
    <form onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4">
      <div className="min-w-0 flex-1 basis-48"><FieldLabel>{t('Name')}</FieldLabel><input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></div>
      <div>
        <FieldLabel>{t('Kind')}</FieldLabel>
        <select value={kind} onChange={(e) => setKind(e.target.value as AcademicEvent['kind'])} className={inputBase}>
          {(Object.keys(EVENT_LABELS) as AcademicEvent['kind'][]).map((k) => <option key={k} value={k}>{t(EVENT_LABELS[k])}</option>)}
        </select>
      </div>
      <div><FieldLabel>{t('From')}</FieldLabel><input type="date" required value={start} onChange={(e) => setStart(e.target.value)} className={inputBase} /></div>
      {kind === 'makeup'
        ? <div><FieldLabel>{t('Classes of')}</FieldLabel><input type="date" required value={replaces} onChange={(e) => setReplaces(e.target.value)} className={inputBase} /></div>
        : <div><FieldLabel>{t('To')}</FieldLabel><input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className={inputBase} /></div>}
      <Button type="submit" variant="primary">{t('Add')}</Button>
    </form>
  );
}
