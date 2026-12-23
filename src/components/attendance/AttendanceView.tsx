import type { Course, CourseSession, SchoolData } from '../../lib/types';
import { attendanceOf, classHours, classesToMark, keyOf, setMark } from '../../lib/attendance';
import { t } from '../../lib/i18n';
import { EmptyState } from '../EmptyState';
import { AnswerButtons, HoursMeter, classLine } from './parts';
import { errorText } from '../../lib/errors';

interface Props {
  courses: Course[];
  sessions: CourseSession[];
  school: SchoolData;
  now: Date;
  onOpenCourse: (id: number) => void;
  onChanged: () => void;
  onError: (message: string) => void;
}

/** All courses at a glance, the closest to its limit first. */
export function AttendanceView({ courses, sessions, school, now, onOpenCourse, onChanged, onError }: Props) {
  const data = { sessions, ...school };
  const counted = courses.flatMap((course) => {
    const rule = school.rules.get(course.id);
    if (!rule) return [];
    const parts = attendanceOf(course, rule, data, school.marks, now);
    return [{ course, parts, left: Math.min(...parts.map((p) => p.left)) }];
  }).sort((a, b) => a.left - b.left);
  const rest = courses.filter((c) => !school.rules.has(c.id));
  const open = classesToMark(courses, school.rules, data, school.marks, now);

  return (
    <div className="mx-auto max-w-3xl px-8 py-8 max-md:px-4 max-md:py-5">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{t('Attendance')}</h1>
        <p className="mt-0.5 text-sm text-muted">{t('How many hours you can still miss, course by course.')}</p>
      </header>

      {courses.length === 0 && <EmptyState pose="nap" text={t('Add a course first. Then each one gets its own Attendance tab.')} />}

      {open.length > 0 && (
        <section className="mb-7">
          <h2 className="mb-2 text-[13px] font-semibold text-ink">{t('Were you there?')}</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
            {open.map((c) => (
              <li key={keyOf(c)} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
                <div className="min-w-0 flex-1 basis-56 text-sm text-ink">
                  <span className="font-medium">{c.course.name}</span> <span className="text-muted">{classLine(c)}</span>
                </div>
                <AnswerButtons value={null} onAnswer={(s) => void setMark(c, s).catch((e) => onError(errorText(e))).finally(onChanged)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="space-y-3">
        {counted.map(({ course, parts }) => (
          <button key={course.id} type="button" onClick={() => onOpenCourse(course.id)}
            className="block w-full rounded-2xl border border-line bg-surface px-5 py-4 text-left shadow-sm transition-colors hover:border-accent/50"
            style={{ borderLeft: `4px solid ${course.color}` }}>
            <div className="mb-2 text-sm font-semibold text-ink">{course.name}{course.title && <span className="ml-2 font-normal text-muted">{course.title}</span>}</div>
            <div className="space-y-3">
              {parts.map((p) => (
                <HoursMeter key={p.part} part={p} small
                  weeklyHours={sessions.filter((s) => s.course_id === course.id && (p.part === 'all' || (p.part === 'lab') === (s.kind === 'lab')))
                    .reduce((n, s) => n + classHours(s.start_time, s.end_time), 0)} />
              ))}
            </div>
          </button>
        ))}
      </div>

      {rest.length > 0 && (
        <section className="mt-7">
          <h2 className="mb-2 text-[13px] font-semibold text-ink">{t('Not counted yet')}</h2>
          <div className="flex flex-wrap gap-2">
            {rest.map((c) => (
              <button key={c.id} type="button" onClick={() => onOpenCourse(c.id)}
                className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-sm text-ink hover:bg-surface-2">
                <span className="size-2.5 rounded-[3px]" style={{ background: c.color }} /> {c.name}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
