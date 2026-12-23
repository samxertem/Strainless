import type { ClassOccurrence, Course, CourseSession, SchoolData } from '../../lib/types';
import { classesToMark, keyOf, setMark } from '../../lib/attendance';
import { t } from '../../lib/i18n';
import { AnswerButtons, classLine } from './parts';
import { errorText } from '../../lib/errors';

interface Props {
  courses: Course[];
  sessions: CourseSession[];
  school: SchoolData;
  now: Date;
  onChanged: () => void;
  onError: (message: string) => void;
}

/** How many are asked at once; the rest wait in the Attendance page. */
const ASKED = 3;

/** "Were you there?" for classes that ended without an answer. Shows nothing when everything is answered. */
export function MarkClasses({ courses, sessions, school, now, onChanged, onError }: Props) {
  const open = classesToMark(courses, school.rules, { sessions, ...school }, school.marks, now);
  if (open.length === 0) return null;
  const answer = (c: ClassOccurrence) => (status: Parameters<typeof setMark>[1]) =>
    void setMark(c, status).catch((e) => onError(errorText(e))).finally(onChanged);

  return (
    <section className="mb-7 rounded-2xl border border-line bg-surface p-4 shadow-sm">
      <h2 className="text-sm font-medium text-ink">{t('Were you there?')}</h2>
      <ul className="mt-2 divide-y divide-line">
        {open.slice(0, ASKED).map((c) => (
          <li key={keyOf(c)} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
            <div className="min-w-0 flex-1 basis-44">
              <div className="flex items-center gap-2 text-sm text-ink">
                <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: c.course.color }} />
                <span className="font-medium">{c.course.name}</span>
              </div>
              <div className="mt-0.5 text-xs text-muted">{classLine(c)}</div>
            </div>
            <AnswerButtons value={null} onAnswer={answer(c)} compact />
          </li>
        ))}
      </ul>
      {open.length > ASKED && <p className="mt-1 text-xs text-muted">{t('{n} more on the Attendance page', { n: open.length - ASKED })}</p>}
    </section>
  );
}
