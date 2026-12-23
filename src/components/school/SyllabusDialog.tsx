import { useMemo, useState } from 'react';
import { FileUp } from 'lucide-react';
import type { AcademicEvent, AttendanceRule, Category, Course, GradePart, NewItem } from '../../lib/types';
import { CATEGORY_COLORS } from '../../lib/types';
import { saveRule } from '../../lib/attendance';
import { addTopics, createCourse, updateCourse } from '../../lib/courses';
import { createItem } from '../../lib/db';
import { formatDay, joinDue, toDateInput } from '../../lib/dates';
import { examCategory } from '../../lib/filing';
import { addGradeParts, expandParts, listAllGradeParts } from '../../lib/grades';
import { language, t, tn } from '../../lib/i18n';
import { showNotice } from '../../lib/notice';
import { pickDocument } from '../../lib/pickDocument';
import { readSyllabus, topicTitles, type Syllabus } from '../../lib/syllabus';
import { squash } from '../../lib/textMatch';
import { Button, FieldLabel, Modal, inputBase, inputClass } from '../ui';
import { errorText } from '../../lib/errors';

interface Props {
  /** The course it is for; null = the one named in the syllabus, new if it isn't there yet. */
  course: Course | null;
  courses: Course[];
  categories: Category[];
  events: AcademicEvent[];
  rules: Map<number, AttendanceRule>;
  initialText?: string;
  onClose: () => void;
  /** `isNew`: the course was just made, so class times are the natural next step. */
  onSaved: (courseId: number, isNew: boolean) => void;
}

/** Reads a syllabus and shows what was found. Nothing is saved until the user agrees. */
export function SyllabusDialog(p: Props) {
  const [text, setText] = useState(p.initialText ?? '');
  const [found, setFound] = useState<Syllabus | null>(() => (p.initialText ? readSyllabus(p.initialText) : null));
  const [error, setError] = useState<string | null>(null);

  const read = (from: string) => {
    const s = readSyllabus(from);
    const empty = !s.weeks.length && !s.grading.length && !s.attendance.length && !s.code;
    setError(empty ? t('I couldn’t find topics, grading or an attendance rule in this.') : null);
    if (!empty) setFound(s);
  };

  return (
    <Modal title={p.course ? t('Syllabus of {course}', { course: p.course.name }) : t('Read a syllabus')} onClose={p.onClose} width="w-[680px]">
      <div className="p-5 max-md:p-4">
        {found ? <Review {...p} found={found} onError={setError} onBack={() => setFound(null)} /> : (
          <>
            <p className="mb-4 text-sm text-muted">{t('Strainless looks for the weekly topics, what the grade is made of, exam dates and the attendance rule. You check everything before it’s saved.')}</p>
            <Button onClick={() => void pickDocument(t('Choose the syllabus')).then((d) => d && read(d.text.pages.join('\n')), (e) => setError(errorText(e)))}>
              <FileUp size={14} /> {t('Choose a file…')}
            </Button>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={9} placeholder={t('…or paste the syllabus here')} className={`${inputClass} mt-4 resize-y`} />
            <div className="mt-3"><Button variant="primary" disabled={!text.trim()} onClick={() => read(text)}>{t('Read it')}</Button></div>
          </>
        )}
        {error && <p className="mt-4 text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  );
}

function Review({ course: given, courses, categories, events, rules, found, onSaved, onBack, onError }: Props & { found: Syllabus; onBack: () => void; onError: (m: string | null) => void }) {
  const course = given ?? (found.code ? courses.find((c) => squash(c.name) === squash(found.code!)) : undefined) ?? null;
  const [code, setCode] = useState(found.code ?? '');
  const [title, setTitle] = useState(found.title ?? '');
  const [lecturer, setLecturer] = useState(found.lecturer ?? '');
  const titles = useMemo(() => topicTitles(found.weeks, language === 'tr' ? 'Hafta' : 'Week'), [found]);
  const parts = useMemo(() => expandParts(found.grading), [found]);
  const [topics, setTopics] = useState(!course?.topic_count);
  const [grading, setGrading] = useState(true);
  const all = found.attendance.find((a) => a.part !== 'lab');
  const lab = found.attendance.find((a) => a.part === 'lab');
  const [count, setCount] = useState(Boolean(all || lab));
  const [percent, setPercent] = useState(String(all?.percent ?? 70));
  const [labPercent, setLabPercent] = useState(lab ? String(lab.percent) : '');
  const [exams, setExams] = useState(true);
  const [busy, setBusy] = useState(false);
  const mismatch = given && found.code && squash(found.code) !== squash(given.name);
  const okPercent = (v: string) => v !== '' && Number(v) >= 0 && Number(v) <= 100;

  const save = async () => {
    setBusy(true);
    onError(null);
    try {
      let id = course?.id;
      if (!course) {
        const today = toDateInput(new Date());
        // The semester that is running or comes next, if the academic calendar is there.
        const end = events.filter((e) => e.kind === 'term_end' && e.end_day >= today).sort((a, b) => a.end_day.localeCompare(b.end_day))[0];
        const start = end && events.filter((e) => e.kind === 'term_start' && e.start_day < end.end_day).sort((a, b) => b.start_day.localeCompare(a.start_day))[0];
        id = await createCourse({
          name: code.trim(), title: title.trim(), instructor: lecturer.trim(), color: CATEGORY_COLORS[(courses.length * 5) % CATEGORY_COLORS.length],
          term_start: start?.start_day ?? null, term_end: end?.end_day ?? null,
        });
      } else if ((title && !course.title) || (lecturer && !course.instructor)) {
        await updateCourse(course, { ...course, title: course.title || title, instructor: course.instructor || lecturer });
      }
      if (topics && titles.length) await addTopics(id!, titles);
      if (grading && parts.length) {
        const have = new Set((await listAllGradeParts()).filter((g: GradePart) => g.course_id === id).map((g) => g.name));
        await addGradeParts(id!, parts.filter((x) => !have.has(x.name)));
      }
      if (count && okPercent(percent)) {
        const old = rules.get(id!);
        await saveRule({
          course_id: id!, percent: Number(percent), lab_percent: okPercent(labPercent) ? Number(labPercent) : null,
          reports_count: old?.reports_count ?? 1, missed_before: old?.missed_before ?? 0,
        });
      }
      const name = course?.name ?? code.trim();
      if (exams) {
        for (const e of found.exams) {
          const category = examCategory(categories, e.name);
          if (!category) continue;
          const task: NewItem = { title: `${name} ${e.name}`, category_id: category.id, course: name, ...joinDue(e.day, e.time ?? '') };
          await createItem(task);
        }
      }
      showNotice(t('{course} is set up from its syllabus.', { course: name }));
      onSaved(id!, !course);
    } catch (e) {
      onError(String(e).includes('UNIQUE') ? t('There’s already a course called “{name}”.', { name: code.trim() }) : errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {mismatch && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-ink">{t('This syllabus is for {code}, not {course}. Is that right?', { code: found.code!, course: given.name })}</p>}
      {!course && (
        <div>
          <div className="grid grid-cols-[1fr_2fr] gap-3">
            <div><FieldLabel>{t('Code')}</FieldLabel><input value={code} onChange={(e) => setCode(e.target.value)} className={inputClass} /></div>
            <div><FieldLabel>{t('Title')}</FieldLabel><input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></div>
          </div>
          <div className="mt-3"><FieldLabel>{t('Lecturer')}</FieldLabel><input value={lecturer} onChange={(e) => setLecturer(e.target.value)} className={inputClass} /></div>
        </div>
      )}
      {titles.length > 0 && (
        <Part on={topics} onChange={setTopics} title={tn(titles.length, '1 topic', '{n} topics')}
          note={course?.topic_count ? t('{course} already has {n} topics; these would be added after them.', { course: course.name, n: course.topic_count }) : undefined}>
          <ol className="max-h-44 space-y-0.5 overflow-y-auto text-[13px] text-ink">{titles.map((x, i) => <li key={i}>{x}</li>)}</ol>
        </Part>
      )}
      {parts.length > 0 && (
        <Part on={grading} onChange={setGrading} title={t('Grading')}>
          <p className="text-[13px] text-ink">{found.grading.map((g) => `${g.count > 1 ? `${g.count} × ` : ''}${g.name} ${g.weight}%`).join(' · ')}</p>
        </Part>
      )}
      <Part on={count} onChange={setCount} title={t('Attendance')}
        note={found.attendance.length === 0 ? t('The syllabus doesn’t say how much you have to attend. Type it if you know it.') : undefined}>
        {found.attendance.map((a) => <p key={a.quote} className="mb-2 border-l-2 border-line pl-2.5 text-[13px] text-muted italic">“{a.quote}”</p>)}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink">
          <label className="inline-flex items-center gap-1.5">{t('Attendance required')} <input type="number" min={0} max={100} value={percent} onChange={(e) => setPercent(e.target.value)} className={`${inputBase} w-20`} /> %</label>
          {(lab || found.labHours) ? <label className="inline-flex items-center gap-1.5">{t('For labs')} <input type="number" min={0} max={100} value={labPercent} placeholder="–" onChange={(e) => setLabPercent(e.target.value)} className={`${inputBase} w-20`} /> %</label> : null}
        </div>
      </Part>
      {found.exams.length > 0 && (
        <Part on={exams} onChange={setExams} title={t('Exam dates')}>
          <ul className="text-[13px] text-ink">{found.exams.map((e, i) => <li key={i}>{e.name}: {formatDay(new Date(`${e.day}T00:00`))}{e.time ? ` ${e.time}` : ''}</li>)}</ul>
        </Part>
      )}
      <div className="flex gap-2">
        <Button variant="primary" disabled={busy || (!course && !code.trim()) || (count && !okPercent(percent))} onClick={() => void save()}>
          {course ? t('Add to {course}', { course: course.name }) : t('Create course')}
        </Button>
        <Button onClick={onBack}>{t('Back')}</Button>
      </div>
    </div>
  );
}

function Part({ on, onChange, title, note, children }: { on: boolean; onChange: (v: boolean) => void; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      <label className="flex items-center gap-2.5 text-sm font-medium text-ink">
        <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="accent-[var(--accent)]" /> {title}
      </label>
      {note && <p className="mt-1 ml-6 text-xs text-muted">{note}</p>}
      <div className={`mt-2 ml-6 ${on ? '' : 'pointer-events-none opacity-40'}`}>{children}</div>
    </section>
  );
}
