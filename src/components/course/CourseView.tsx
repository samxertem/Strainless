import type { RefObject } from 'react';
import { Clock, Download, MapPin, Pencil } from 'lucide-react';
import { courseExport } from '../../lib/exporting';
import { exportWithNotice } from '../folders/transfer';
import type { Category, Course, CourseSession, Item, NewItem, SchoolData } from '../../lib/types';
import { SESSION_KIND_LABELS } from '../../lib/types';
import { weekdayNames } from '../../lib/dates';
import type { RowContext } from '../ItemRow';
import { ItemListView } from '../ItemListView';
import { QuickAdd } from '../QuickAdd';
import { StarredList } from '../StarredList';
import { TopicsTab } from './TopicsTab';
import { LibraryTab } from './LibraryTab';
import { NotesTab } from './NotesTab';
import { GradesTab } from './GradesTab';
import { AttendanceTab } from '../attendance/AttendanceTab';
import type { GradeStep } from '../../lib/grades';
import { t } from '../../lib/i18n';
import { errorText } from '../../lib/errors';

export type CourseTab = 'topics' | 'library' | 'notes' | 'starred' | 'tasks' | 'attendance' | 'grades';

interface Props {
  course: Course;
  sessions: CourseSession[];
  items: Item[];
  categories: Category[];
  courseNames: string[];
  ctx: RowContext;
  tab: CourseTab;
  onTab: (tab: CourseTab) => void;
  /** Open this note when the Notes tab mounts (from search). */
  noteId?: number;
  refreshKey: number;
  dropKey: string | null;
  quickAddRef: RefObject<HTMLInputElement | null>;
  school: SchoolData;
  scale: GradeStep[];
  onScale: (scale: GradeStep[] | null) => void;
  onReadSyllabus: () => void;
  onEdit: () => void;
  onAddItem: (input: NewItem) => Promise<void>;
  onChanged: () => void;
  onError: (message: string) => void;
}

const SHORT_DAYS = weekdayNames('short');

export function CourseView(p: Props) {
  const { course } = p;
  const courseItems = p.items.filter((i) => i.course === course.name);
  const open = courseItems.filter((i) => i.status !== 'done').length;

  const tabs: { key: CourseTab; label: string; count?: number }[] = [
    { key: 'topics', label: t('Topics'), count: course.topic_count || undefined },
    { key: 'library', label: t('Library'), count: course.file_count || undefined },
    { key: 'notes', label: t('Notes') },
    { key: 'starred', label: t('Starred') },
    { key: 'tasks', label: t('Tasks'), count: open || undefined },
    { key: 'attendance', label: t('Attendance') },
    { key: 'grades', label: t('Grades') },
  ];

  return (
    <div className="mx-auto max-w-5xl px-8 py-8 max-md:px-4 max-md:py-5">
      <header className="mb-6 flex items-start gap-4 max-md:flex-wrap max-md:gap-3">
        <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl text-sm font-semibold text-white"
          style={{ background: course.color }}>
          {course.name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 3).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1 max-md:basis-[calc(100%-4rem)]">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{course.name}</h1>
          {(course.title || course.instructor) && (
            <p className="mt-0.5 text-sm text-muted">{[course.title, course.instructor].filter(Boolean).join(' · ')}</p>
          )}
          {p.sessions.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {p.sessions.map((s) => (
                <span key={s.id} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs whitespace-nowrap text-ink">
                  <Clock size={11} className="text-muted" />
                  {SHORT_DAYS[s.weekday]} {s.start_time}–{s.end_time}
                  <span className="text-muted">{SESSION_KIND_LABELS[s.kind]}</span>
                  {s.location && <span className="inline-flex items-center gap-0.5 text-muted"><MapPin size={10} />{s.location}</span>}
                </span>
              ))}
            </div>
          )}
        </div>
        <button type="button" title={t('Export the library, notes, topics and task files as a folder')}
          onClick={() => void exportWithNotice(course.name, () => courseExport(course)).catch((e) => p.onError(errorText(e)))}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink hover:bg-surface-2">
          <Download size={13} /> {t('Export')}
        </button>
        <button type="button" onClick={p.onEdit}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink hover:bg-surface-2">
          <Pencil size={13} /> {p.sessions.length === 0 ? t('Edit & add schedule') : t('Edit')}
        </button>
      </header>

      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((tab) => (
          <button key={tab.key} type="button" onClick={() => p.onTab(tab.key)}
            className={`shrink-0 border-b-2 px-3.5 py-2 text-sm transition-colors max-md:px-3 ${
              p.tab === tab.key ? 'font-medium text-ink' : 'border-transparent text-muted hover:text-ink'}`}
            style={p.tab === tab.key ? { borderColor: course.color } : undefined}>
            {tab.label}
            {tab.count !== undefined && <span className="ml-1.5 text-xs text-muted">{tab.count}</span>}
          </button>
        ))}
      </div>

      {p.tab === 'topics' && (
        <TopicsTab course={course} onReadSyllabus={p.onReadSyllabus} refreshKey={p.refreshKey} dropKey={p.dropKey} onChanged={p.onChanged} onError={p.onError} />
      )}
      {p.tab === 'library' && (
        <LibraryTab course={course} refreshKey={p.refreshKey} dropKey={p.dropKey} onChanged={p.onChanged} onError={p.onError} />
      )}
      {p.tab === 'attendance' && (
        <AttendanceTab course={course} sessions={p.sessions} school={p.school} now={p.ctx.now} onEditCourse={p.onEdit}
          onReadSyllabus={p.onReadSyllabus} onChanged={p.onChanged} onError={p.onError} />
      )}
      {p.tab === 'grades' && (
        <GradesTab course={course} scale={p.scale} onScale={p.onScale} refreshKey={p.refreshKey} onReadSyllabus={p.onReadSyllabus} onError={p.onError} />
      )}
      {p.tab === 'notes' && <NotesTab key={course.id} course={course} initialNoteId={p.noteId} refreshKey={p.refreshKey} onError={p.onError} />}
      {p.tab === 'starred' && (
        <StarredList courseId={course.id} showCourse={false}
          emptyText={t('Nothing starred in {name} yet. Open a slide deck or PDF, select a sentence and press ★.', { name: course.name })} />
      )}
      {p.tab === 'tasks' && (
        <>
          <QuickAdd categories={p.categories} inputRef={p.quickAddRef} onAdd={p.onAddItem} preferredCategoryId={null} course={course.name} />
          <ItemListView key={course.id} items={courseItems} ctx={p.ctx} categories={p.categories} courses={p.courseNames}
            fixed={{ course: true }} emptyText={t('No tasks for {name} yet. Add homework, quizzes and exams above.', { name: course.name })} />
        </>
      )}
    </div>
  );
}
