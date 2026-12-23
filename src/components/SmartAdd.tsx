import { useEffect, useRef, useState } from 'react';
import { Check, FolderInput, ListPlus, Undo2 } from 'lucide-react';
import type { Category, Course, CourseTopic } from '../lib/types';
import { homeworkCategory, rememberPlace } from '../lib/filing';
import { indexNewFiles } from '../lib/fileText';
import { t, tn } from '../lib/i18n';
import { dismissNotice, showNotice } from '../lib/notice';
import { lookAt, put, putAsTask, topicFor, type Incoming, type Place, type SmartContext } from '../lib/smartAdd';
import { Button, FieldLabel, Modal, inputBase, inputClass } from './ui';
import { FileIcon } from './FileIcon';
import { errorText } from '../lib/errors';

/** Files that came in together. */
export interface Batch {
  id: number;
  paths: string[];
  /** Picked with "Read an exam schedule" or "Read a timetable": always opens that list. */
  wanted?: 'exams' | 'timetable';
}

interface Props {
  batches: Batch[];
  context: SmartContext;
  categories: Category[];
  /** Opens the check list for a syllabus; `then` files the syllabus itself once its course is known. */
  onSyllabus: (file: Incoming, course: Course | null, then: (courseId: number) => void) => void;
  onCalendar: (file: Incoming) => void;
  onExams: (file: Incoming) => void;
  onTimetable: (file: Incoming) => void;
  onChanged: () => void;
  onError: (message: string) => void;
}

interface Row {
  key: number;
  file: Incoming;
  /** Where it is now; null while it still needs an answer. */
  done: { label: string; already: boolean; undo: () => Promise<void> } | null;
}

let nextKey = 1;

/** Decides where new files go. Files the sure ones by itself and asks about the rest. */
export function SmartAdd({ batches, context, categories, onSyllabus, onCalendar, onExams, onTimetable, onChanged, onError }: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [topics, setTopics] = useState<CourseTopic[]>([]);
  const [open, setOpen] = useState(false);
  const seen = useRef(0);
  const working = useRef<Promise<void>>(Promise.resolve());
  const ctx = useRef(context);
  ctx.current = context;

  const placeLabel = (place: Place, from = topics): string => {
    if (place.kind === 'documents') return t('Documents');
    const course = ctx.current.courses.find((c) => c.id === place.courseId)?.name ?? '';
    const topic = from.find((x) => x.id === place.topicId)?.title;
    return topic ? `${course} · ${topic}` : course;
  };
  const setDone = (key: number, done: Row['done']) => setRows((all) => all.map((r) => (r.key === key ? { ...r, done } : r)));

  const bestPlace = (file: Incoming): Place =>
    file.filing.kind === 'document' || !file.filing.courses[0]
      ? { kind: 'documents' }
      : { kind: 'course', courseId: file.filing.courses[0].courseId, topicId: file.filing.topicId };

  const process = async (batch: Batch) => {
    showNotice(batch.wanted ? t('Reading the photo…') : t('Looking at what you added…'), { busy: true });
    const looked = await lookAt(batch.paths, ctx.current, (i, n) => n > 2 && showNotice(t('Looking at {n} of {total}…', { n: i + 1, total: n }), { busy: true }), batch.wanted);
    setTopics(looked.topics);
    dismissNotice();
    if (looked.files.length === 0) return showNotice(t('There were no files in there.'));

    // One syllabus or calendar on its own: straight to its check list.
    const only = looked.files.length === 1 ? looked.files[0] : null;
    if (only?.filing.kind === 'calendar') return onCalendar(only);
    if (only?.filing.kind === 'syllabus') return syllabus(only);
    if (only?.filing.kind === 'exams') return onExams(only);
    if (only?.filing.kind === 'timetable') return onTimetable(only);

    const fresh: Row[] = [];
    for (const file of looked.files) {
      const row: Row = { key: nextKey++, file, done: null };
      if (file.filing.sure && ['library', 'document', 'photo'].includes(file.filing.kind)) {
        try {
          const placed = await put(file, bestPlace(file));
          row.done = { label: placeLabel(placed.place, looked.topics), already: placed.already, undo: placed.undo };
        } catch (e) {
          onError(`${file.name}: ${errorText(e)}`);
          continue;
        }
      }
      fresh.push(row);
    }
    setRows((old) => [...old.filter((r) => !r.done), ...fresh]);
    onChanged();
    indexNewFiles();
    if (fresh.some((r) => !r.done)) return setOpen(true);
    if (fresh.length === 0) return;

    const added = fresh.filter((r) => !r.done!.already);
    const places = [...new Set((added.length ? added : fresh).map((r) => r.done!.label))];
    const known = fresh.length - added.length;
    const text = added.length === 0 ? t('Already in {place}.', { place: places.join(', ') })
      : fresh.length === 1 ? t('Added to {place}', { place: places[0] })
      : tn(added.length, 'Added 1 file to {place}', 'Added {n} files to {place}', { place: places.length <= 2 ? places.join(', ') : tn(places.length, '1 place', '{n} places') });
    showNotice(added.length && known ? `${text}. ${tn(known, '1 was already there.', '{n} were already there.')}` : text, {
      actions: added.length === 0 ? [] : [
        { label: t('Undo'), run: () => void undoAll(added) },
        { label: t('Change'), run: () => setOpen(true) },
      ],
    });
  };

  const undoAll = async (list: Row[]) => {
    try {
      for (const r of list) await r.done!.undo();
      setRows((all) => all.filter((r) => !list.some((x) => x.key === r.key)));
      showNotice(t('Undone.'));
    } catch (e) {
      onError(errorText(e));
    }
    onChanged();
  };

  useEffect(() => {
    const fresh = batches.filter((b) => b.id > seen.current);
    if (!fresh.length) return;
    seen.current = fresh[fresh.length - 1].id;
    for (const b of fresh) {
      working.current = working.current.then(() => process(b)).catch((e) => { dismissNotice(); onError(errorText(e)); });
    }
  });

  const syllabus = (file: Incoming, key?: number) => {
    const course = ctx.current.courses.find((c) => c.id === file.filing.courses[0]?.courseId) ?? null;
    onSyllabus(file, course, (courseId) => {
      void put(file, { kind: 'course', courseId, topicId: null })
        .then((p) => key !== undefined && setDone(key, { label: placeLabel(p.place), already: p.already, undo: p.undo }), (e) => onError(errorText(e)))
        .finally(onChanged);
    });
  };

  /** The user chose: file it there and remember for the next file of this series. */
  const move = async (row: Row, place: Place) => {
    try {
      if (row.done) await row.done.undo();
      const placed = await put(row.file, place);
      setDone(row.key, { label: placeLabel(placed.place), already: placed.already, undo: placed.undo });
      if (row.file.filing.kind !== 'photo') await rememberPlace(row.file.name, place.kind === 'documents' ? null : place.courseId);
      indexNewFiles();
    } catch (e) {
      onError(errorText(e));
    }
    onChanged();
  };

  if (!open || rows.length === 0) return null;
  const waiting = rows.filter((r) => !r.done).length;
  const close = () => { setOpen(false); setRows([]); };

  return (
    <Modal title={waiting ? tn(waiting, 'Where does this go?', 'Where do these {n} go?') : t('Added')} onClose={close} width="w-[640px]"
      footer={<div className="flex justify-end"><Button variant={waiting ? 'default' : 'primary'} onClick={close}>{waiting ? t('Leave the rest') : t('Done')}</Button></div>}>
      <ul className="divide-y divide-line">
        {rows.map((row) => (
          <li key={row.key} className="px-5 py-4 max-md:px-4">
            <div className="flex items-center gap-2.5">
              <FileIcon name={row.file.name} size={16} tinted />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{row.file.name}</span>
            </div>
            <div className="mt-2.5 ml-6.5">
              {row.done ? (
                <DoneLine row={row} courses={context.courses} topics={topics} onMove={(p) => void move(row, p)}
                  onUndo={() => void row.done!.undo().then(() => setDone(row.key, null), (e) => onError(errorText(e))).finally(onChanged)} />
              ) : row.file.filing.kind === 'syllabus' ? (
                <Button variant="primary" onClick={() => syllabus(row.file, row.key)}>{t('Read this syllabus…')}</Button>
              ) : row.file.filing.kind === 'calendar' ? (
                <Button variant="primary" onClick={() => { setRows((all) => all.filter((r) => r.key !== row.key)); onCalendar(row.file); }}>{t('Read this calendar…')}</Button>
              ) : row.file.filing.kind === 'exams' ? (
                <Button variant="primary" onClick={() => { setRows((all) => all.filter((r) => r.key !== row.key)); onExams(row.file); }}>{t('Check the exams in it…')}</Button>
              ) : row.file.filing.kind === 'timetable' ? (
                <Button variant="primary" onClick={() => { setRows((all) => all.filter((r) => r.key !== row.key)); onTimetable(row.file); }}>{t('Check the timetable in it…')}</Button>
              ) : row.file.filing.kind === 'homework' ? (
                <TaskForm file={row.file} courses={context.courses} categories={categories}
                  onAdd={(task) => void putAsTask(row.file, task)
                    .then((undo) => setDone(row.key, { label: t('Task “{title}”', { title: task.title }), already: false, undo }), (e) => onError(errorText(e))).finally(onChanged)}
                  onFileOnly={() => setRows((all) => all.map((r) => (r.key === row.key ? { ...r, file: { ...r.file, filing: { ...r.file.filing, kind: 'library' } } } : r)))} />
              ) : (
                <Guesses file={row.file} courses={context.courses} topics={topics} now={context.now} label={placeLabel} onPick={(p) => void move(row, p)} />
              )}
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function DoneLine({ row, courses, topics, onMove, onUndo }: {
  row: Row; courses: Course[]; topics: CourseTopic[]; onMove: (p: Place) => void; onUndo: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const { label, already } = row.done!;
  if (changing) return <PlacePicker courses={courses} topics={topics} onPick={(p) => { setChanging(false); onMove(p); }} />;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <span className="inline-flex items-center gap-1.5 text-ink"><Check size={14} className="text-accent" /> {already ? t('Already in {place}.', { place: label }) : label}</span>
      {!already && (
        <>
          <button type="button" onClick={onUndo} className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"><Undo2 size={12} /> {t('Undo')}</button>
          {row.file.filing.kind !== 'homework' && <button type="button" onClick={() => setChanging(true)} className="text-xs text-accent hover:underline">{t('Change')}</button>}
        </>
      )}
    </div>
  );
}

const MAX_GUESSES = 3;

function Guesses({ file, courses, topics, now, label, onPick }: {
  file: Incoming; courses: Course[]; topics: CourseTopic[]; now: Date; label: (p: Place) => string; onPick: (p: Place) => void;
}) {
  const [other, setOther] = useState(false);
  const guessed = file.filing.courses.flatMap((g) => courses.find((c) => c.id === g.courseId) ?? []);
  const shown = (guessed.length ? guessed : courses).slice(0, MAX_GUESSES);
  if (other) return <PlacePicker courses={courses} topics={topics} onPick={onPick} />;
  return (
    <div className="flex flex-wrap gap-2">
      {shown.map((c) => {
        const place: Place = { kind: 'course', courseId: c.id, topicId: topicFor(file, c, topics, now) };
        return (
          <button key={c.id} type="button" onClick={() => onPick(place)}
            className="inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-sm text-ink hover:border-accent/60">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: c.color }} /> <span className="truncate">{label(place)}</span>
          </button>
        );
      })}
      <button type="button" onClick={() => onPick({ kind: 'documents' })} className="rounded-full border border-line bg-surface px-3 py-1.5 text-sm text-ink hover:border-accent/60">{t('Documents')}</button>
      <button type="button" onClick={() => setOther(true)} className="px-2 py-1.5 text-sm text-muted hover:text-ink">{t('Somewhere else…')}</button>
    </div>
  );
}

function PlacePicker({ courses, topics, onPick }: { courses: Course[]; topics: CourseTopic[]; onPick: (p: Place) => void }) {
  const [course, setCourse] = useState<string>(courses[0] ? String(courses[0].id) : 'documents');
  const [topic, setTopic] = useState('');
  const own = topics.filter((x) => String(x.course_id) === course);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select value={course} onChange={(e) => { setCourse(e.target.value); setTopic(''); }} className={inputBase}>
        {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        <option value="documents">{t('Documents')}</option>
      </select>
      {own.length > 0 && (
        <select value={topic} onChange={(e) => setTopic(e.target.value)} className={`${inputBase} max-w-56`}>
          <option value="">{t('No topic')}</option>
          {own.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
        </select>
      )}
      <Button variant="primary" onClick={() => onPick(course === 'documents' ? { kind: 'documents' } : { kind: 'course', courseId: Number(course), topicId: topic ? Number(topic) : null })}>
        <FolderInput size={14} /> {t('Put it here')}
      </Button>
    </div>
  );
}

function TaskForm({ file, courses, categories, onAdd, onFileOnly }: {
  file: Incoming; courses: Course[]; categories: Category[];
  onAdd: (task: { title: string; categoryId: number; course: string | null; day: string; time: string }) => void; onFileOnly: () => void;
}) {
  const guess = file.filing.task;
  const [title, setTitle] = useState(guess?.title ?? file.name);
  const [course, setCourse] = useState(courses.find((c) => c.id === file.filing.courses[0]?.courseId)?.name ?? '');
  const [categoryId, setCategoryId] = useState(homeworkCategory(categories)?.id ?? 0);
  const [day, setDay] = useState(guess?.due?.day ?? '');
  const [time, setTime] = useState(guess?.due?.time ?? '');
  return (
    <div>
      <p className="mb-3 text-xs text-muted">{t('This looks like homework. Make a task with the file attached?')}</p>
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><FieldLabel>{t('Task')}</FieldLabel><input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></div>
        <div>
          <FieldLabel>{t('Course')}</FieldLabel>
          <select value={course} onChange={(e) => setCourse(e.target.value)} className={inputClass}>
            <option value="">{t('None')}</option>
            {courses.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <FieldLabel>{t('Category')}</FieldLabel>
          <select value={categoryId} onChange={(e) => setCategoryId(Number(e.target.value))} className={inputClass}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div><FieldLabel>{t('Due')}</FieldLabel><input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={inputClass} /></div>
        <div><FieldLabel>{t('Time')}</FieldLabel><input type="time" value={time} disabled={!day} onChange={(e) => setTime(e.target.value)} className={`${inputClass} disabled:opacity-50`} /></div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" disabled={!title.trim() || !categoryId} onClick={() => onAdd({ title: title.trim(), categoryId, course: course || null, day, time })}><ListPlus size={14} /> {t('Make the task')}</Button>
        <Button onClick={onFileOnly}>{t('Only keep the file')}</Button>
      </div>
    </div>
  );
}
