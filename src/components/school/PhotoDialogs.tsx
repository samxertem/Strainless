import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Plus, Trash2, ZoomIn } from 'lucide-react';
import type { AcademicEvent, Category, Course, CourseSession, Item, SessionKind } from '../../lib/types';
import { SESSION_KIND_LABELS } from '../../lib/types';
import type { SessionFields } from '../../lib/courses';
import { formatDue, weekdayNames } from '../../lib/dates';
import { errorText } from '../../lib/errors';
import type { PhotoExam } from '../../lib/examPhoto';
import { examKind, type ExamKind } from '../../lib/exams';
import { examCategory } from '../../lib/filing';
import { readPicked } from '../../lib/files';
import { indexNewFiles } from '../../lib/fileText';
import { t, tn } from '../../lib/i18n';
import { showNotice } from '../../lib/notice';
import { isAt, saveExams, saveTimetable, sameExam, type Undo } from '../../lib/photoSave';
import type { PhotoClass } from '../../lib/photoTimetable';
import { put, type Incoming } from '../../lib/smartAdd';
import { squash } from '../../lib/textMatch';
import { Button, Modal, inputBase } from '../ui';

interface Common {
  file: Incoming;
  courses: Course[];
  events: AcademicEvent[];
  onChanged: () => void;
  onError: (message: string) => void;
  onClose: () => void;
}

const COURSE_LIST = 'photo-courses';

/** The photo to compare with, and the parts both lists share. */
function PhotoCheck({ title, intro, children, keep, onKeep, file, footer, courses, onClose }: {
  title: string; intro: string; children: ReactNode; keep: boolean; onKeep: (v: boolean) => void; file: Incoming; footer: ReactNode; courses: Course[]; onClose: () => void;
}) {
  const [url, setUrl] = useState('');
  const [large, setLarge] = useState(false);
  useEffect(() => {
    let made = '';
    let gone = false;
    void readPicked(file.path).then((data) => {
      if (gone) return;
      made = URL.createObjectURL(new Blob([data]));
      setUrl(made);
    }, () => {});
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [file.path]);

  return (
    <Modal title={title} onClose={onClose} width="w-[760px]" footer={footer}>
      <div className="p-5 max-md:p-4">
        <p className="mb-3 text-sm text-muted">{intro}</p>
        {url && (
          <button type="button" onClick={() => setLarge((v) => !v)} title={large ? t('Smaller') : t('Larger')}
            className={`relative mb-4 block w-full overflow-auto rounded-xl border border-line bg-surface-2 ${large ? 'max-h-[60vh]' : 'h-44'}`}>
            <img src={url} alt="" className={large ? 'w-full' : 'mx-auto h-full object-contain'} />
            {!large && <span className="absolute right-2 bottom-2 rounded-md bg-surface/90 p-1.5 text-muted"><ZoomIn size={14} /></span>}
          </button>
        )}
        <datalist id={COURSE_LIST}>{courses.map((c) => <option key={c.id} value={c.name}>{c.title}</option>)}</datalist>
        {children}
        <label className="mt-4 flex items-center gap-2.5 text-sm text-ink">
          <input type="checkbox" checked={keep} onChange={(e) => onKeep(e.target.checked)} className="accent-[var(--accent)]" /> {t('Keep the photo in Documents')}
        </label>
      </div>
    </Modal>
  );
}

const Check = ({ text }: { text: string }) => <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] text-warn">{text}</span>;

/** Saves, keeps the photo when wanted, and says so with an Undo. */
async function finish(p: Common, keep: boolean, save: () => Promise<Undo>, text: string): Promise<void> {
  const undo = await save();
  let removePhoto: Undo = async () => {};
  if (keep) {
    try {
      removePhoto = (await put(p.file, { kind: 'documents' })).undo;
      indexNewFiles();
    } catch (e) {
      p.onError(errorText(e)); // the dates are saved; only the picture isn't
    }
  }
  p.onChanged();
  p.onClose();
  showNotice(text, { actions: [{ label: t('Undo'), run: () => void undo().then(removePhoto).then(() => showNotice(t('Undone.')), (e) => p.onError(errorText(e))).finally(p.onChanged) }] });
}

// ---------- exams ----------

const TITLES: Record<ExamKind, string> = { final: t('final exam'), midterm: t('midterm exam'), quiz: t('quiz'), exam: t('exam') };

interface ExamRow { key: number; on: boolean | null; course: string; day: string; time: string; categoryId: number; note: string; unsure: boolean }

export function ExamPhotoDialog(p: Common & { exams: PhotoExam[]; items: Item[]; categories: Category[] }) {
  const byId = useMemo(() => new Map(p.categories.map((c) => [c.id, c])), [p.categories]);
  const categoryFor = (kind: ExamKind | null) => examCategory(p.categories, kind ?? 'final')?.id ?? p.categories[0]?.id ?? 0;
  const [rows, setRows] = useState<ExamRow[]>(() => p.exams.map((e, key) => ({
    key, on: null, course: e.course, day: e.day ?? '', time: e.start ?? '', categoryId: categoryFor(e.kind), unsure: e.unsure,
    note: [e.start && e.end ? `${e.start}–${e.end}` : '', e.room ?? ''].filter(Boolean).join(' · '),
  })));
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = p.exams.some((e) => e.known);
  const change = (key: number, patch: Partial<ExamRow>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, unsure: false, ...patch } : r)));
  const add = () => setRows((all) => [...all, { key: Math.max(-1, ...all.map((r) => r.key)) + 1, on: true, course: '', day: all[all.length - 1]?.day ?? '', time: '', categoryId: all[0]?.categoryId ?? categoryFor(null), note: '', unsure: false }]);

  const shown = rows.map((r) => {
    const kind = examKind({ title: '' }, byId.get(r.categoryId));
    const existing = r.course.trim() ? sameExam(p.items, byId, r.course, kind) : undefined;
    const there = Boolean(existing && r.day && isAt(existing, r.day, r.time));
    const known = p.courses.some((c) => squash(c.name) === squash(r.course));
    // A schedule of the whole department: only your own courses are ticked at first.
    return { ...r, kind, existing, there, known, on: !there && (r.on ?? (known || !mine || p.exams.length <= 8)) };
  });
  const chosen = shown.filter((r) => r.on);
  const ready = chosen.length > 0 && chosen.every((r) => r.course.trim() && r.day);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await finish(p, keep, () => saveExams(chosen.map((r) => ({
        title: `${r.course.trim()} ${TITLES[r.kind ?? 'exam']}`, course: r.course.trim(), categoryId: r.categoryId, day: r.day, time: r.time, note: r.note, existing: r.existing,
      })), p.events), tn(chosen.length, '1 exam is in your calendar.', '{n} exams are in your calendar.'));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <PhotoCheck title={t('Exams in this photo')} file={p.file} courses={p.courses} keep={keep} onKeep={setKeep} onClose={p.onClose}
      intro={rows.length ? t('Please compare these with the photo. Reading a picture can go wrong, and nothing is saved until you add it.') : t('I couldn’t find any exams in this photo. A straight, sharp photo or a screenshot works best. You can also type them in.')}
      footer={(
        <div className="flex flex-wrap items-center justify-end gap-3">
          {error && <span className="min-w-0 flex-1 text-sm text-danger">{error}</span>}
          {chosen.some((r) => !r.day) && <span className="text-xs text-muted">{t('One of them still needs a date.')}</span>}
          <Button onClick={p.onClose}>{t('Cancel')}</Button>
          <Button variant="primary" disabled={!ready || busy} onClick={() => void save()}>{tn(chosen.length, 'Add 1 exam', 'Add {n} exams')}</Button>
        </div>
      )}>
      <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
        {shown.map((r) => (
          <li key={r.key} className={`px-3 py-2.5 ${r.on ? '' : 'opacity-60'}`}>
            <div className="flex flex-wrap items-center gap-2">
              <input type="checkbox" aria-label={r.course} checked={r.on} disabled={r.there} onChange={(e) => setRows((all) => all.map((x) => (x.key === r.key ? { ...x, on: e.target.checked } : x)))} className="accent-[var(--accent)]" />
              <input list={COURSE_LIST} aria-label={t('Course')} placeholder={t('Course')} value={r.course} onChange={(e) => change(r.key, { course: e.target.value })} className={`${inputBase} w-28 font-medium`} />
              <input type="date" aria-label={t('Date')} value={r.day} onChange={(e) => change(r.key, { day: e.target.value })} className={`${inputBase} ${r.on && !r.day ? 'border-warn' : ''}`} />
              <input type="time" aria-label={t('Time')} value={r.time} onChange={(e) => change(r.key, { time: e.target.value })} className={inputBase} />
              <select aria-label={t('Category')} value={r.categoryId} onChange={(e) => change(r.key, { categoryId: Number(e.target.value) })} className={`${inputBase} max-w-36`}>
                {p.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            {(r.note || r.unsure || r.existing || (!r.known && r.course)) && (
              <div className="mt-1.5 ml-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                {r.note && <span>{r.note}</span>}
                {r.unsure && !r.there && <Check text={r.day ? t('Hard to read, please check') : t('Couldn’t read the date')} />}
                {r.there ? <span>{t('Already in the app')}</span>
                  : r.existing ? <span>{t('Moves the one you have ({when})', { when: r.existing.due_at ? formatDue(r.existing, new Date()) : t('no date') })}</span>
                  : !r.known && r.course.trim() ? <span>{t('New course')}</span> : null}
              </div>
            )}
          </li>
        ))}
      </ul>
      <button type="button" onClick={add} className="mt-2 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><Plus size={14} /> {t('Add an exam')}</button>
    </PhotoCheck>
  );
}

// ---------- weekly timetable ----------

interface ClassRow extends SessionFields { key: number; course: string; unsure: boolean }

const KINDS = Object.keys(SESSION_KIND_LABELS) as SessionKind[];
const DAYS = weekdayNames('long');
const same = (a: SessionFields[], b: SessionFields[]) => {
  const list = (x: SessionFields[]) => x.map((s) => [s.weekday, s.start_time, s.end_time, s.kind, squash(s.location)].join('|')).sort().join();
  return list(a) === list(b);
};

export function TimetablePhotoDialog(p: Common & { classes: PhotoClass[]; sessions: CourseSession[] }) {
  const [rows, setRows] = useState<ClassRow[]>(() => p.classes.map((c, key) => ({
    key, course: c.course, weekday: c.weekday ?? 0, start_time: c.start ?? '', end_time: c.end ?? '', kind: c.kind, location: c.room, unsure: c.unsure,
  })));
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (key: number, patch: Partial<ClassRow>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, unsure: false, ...patch } : r)));
  const add = () => setRows((all) => [...all, { key: Math.max(-1, ...all.map((r) => r.key)) + 1, course: '', weekday: all[all.length - 1]?.weekday ?? 0, start_time: '', end_time: '', kind: 'lecture', location: '', unsure: false }]);

  const byCourse = new Map<string, SessionFields[]>();
  for (const r of rows) {
    const name = p.courses.find((c) => squash(c.name) === squash(r.course))?.name ?? r.course.trim();
    byCourse.set(name, [...(byCourse.get(name) ?? []), { weekday: r.weekday, start_time: r.start_time, end_time: r.end_time, kind: r.kind, location: r.location }]);
  }
  const before = (name: string) => { const c = p.courses.find((x) => x.name === name); return c ? p.sessions.filter((s) => s.course_id === c.id) : []; };
  const changed = new Map([...byCourse].filter(([name, list]) => !same(list, before(name))));
  const replaced = [...changed.keys()].filter((name) => before(name).length > 0);
  const complete = rows.length > 0 && rows.every((r) => r.course.trim() && r.start_time && r.end_time > r.start_time);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await finish(p, keep, () => saveTimetable(changed, p.courses, p.sessions, p.events), tn(changed.size, 'The timetable of 1 course is set.', 'The timetable of {n} courses is set.'));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <PhotoCheck title={t('Timetable in this photo')} file={p.file} courses={p.courses} keep={keep} onKeep={setKeep} onClose={p.onClose}
      intro={rows.length ? t('Please compare these with the photo. Reading a picture can go wrong, and nothing is saved until you add it.') : t('I couldn’t find a timetable in this photo. A straight, sharp photo or a screenshot works best. You can also type it in.')}
      footer={(
        <div className="flex flex-wrap items-center justify-end gap-3">
          {error ? <span className="min-w-0 flex-1 text-sm text-danger">{error}</span>
            : complete && changed.size === 0 ? <span className="min-w-0 flex-1 text-sm text-muted">{t('This is the timetable you already have.')}</span>
            : replaced.length > 0 && <span className="min-w-0 flex-1 text-xs text-muted">{t('Replaces the class times of {courses}.', { courses: replaced.join(', ') })}</span>}
          <Button onClick={p.onClose}>{t('Cancel')}</Button>
          <Button variant="primary" disabled={!complete || busy || changed.size === 0} onClick={() => void save()}>{t('Use this timetable')}</Button>
        </div>
      )}>
      <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
        {rows.map((r) => (
          <li key={r.key} className="px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <input list={COURSE_LIST} aria-label={t('Course')} placeholder={t('Course')} value={r.course} onChange={(e) => change(r.key, { course: e.target.value })} className={`${inputBase} w-30 font-medium`} />
              <select aria-label={t('Day')} value={r.weekday} onChange={(e) => change(r.key, { weekday: Number(e.target.value) })} className={inputBase}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
              <input type="time" aria-label={t('From')} value={r.start_time} onChange={(e) => change(r.key, { start_time: e.target.value })} className={inputBase} />
              <input type="time" aria-label={t('To')} value={r.end_time} onChange={(e) => change(r.key, { end_time: e.target.value })} className={inputBase} />
              <select aria-label={t('Kind')} value={r.kind} onChange={(e) => change(r.key, { kind: e.target.value as SessionKind })} className={inputBase}>{KINDS.map((k) => <option key={k} value={k}>{SESSION_KIND_LABELS[k]}</option>)}</select>
              <input aria-label={t('Room')} placeholder={t('Room')} value={r.location} onChange={(e) => change(r.key, { location: e.target.value })} className={`${inputBase} w-20`} />
              <button type="button" onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))} title={t('Remove')} className="rounded-md p-1.5 text-muted hover:text-ink"><Trash2 size={14} /></button>
            </div>
            {(r.unsure || (r.course.trim() && !p.courses.some((c) => squash(c.name) === squash(r.course)))) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted">
                {r.unsure && <Check text={t('Hard to read, please check')} />}
                {!p.courses.some((c) => squash(c.name) === squash(r.course)) && <span>{t('New course')}</span>}
              </div>
            )}
          </li>
        ))}
      </ul>
      <button type="button" onClick={add} className="mt-2 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><Plus size={14} /> {t('Add a class')}</button>
    </PhotoCheck>
  );
}
