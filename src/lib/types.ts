import { t } from './i18n';

export type Status = 'todo' | 'in_progress' | 'waiting' | 'done';
export type Priority = 1 | 2 | 3;

export const STATUS_LABELS: Record<Status, string> = {
  todo: t('To do'),
  in_progress: t('In progress'),
  waiting: t('Waiting'),
  done: t('Done'),
};

export const PRIORITY_LABELS: Record<Priority, string> = {
  1: t('Low'),
  2: t('Normal'),
  3: t('High'),
};

/** Swatches offered when picking a category colour. */
export const CATEGORY_COLORS = [
  '#7c9cd6', '#9d8fd6', '#8e86c9', '#c290b3', '#c98a96', '#d99a83',
  '#d69a85', '#d8ad6e', '#c9a86a', '#b08f74', '#7fb894', '#6fae8f',
  '#5fb0a5', '#74b3cc', '#6f97b5', '#9aa3ad',
];

export type JournalFont = 'hand' | 'serif' | 'sans';

export interface JournalDay {
  day: string;
  mood_photo: string | null;
  font: JournalFont;
}

export interface JournalBlock {
  id: number;
  day: string;
  title: string;
  body: string;
  sort_order: number;
}

export interface Category {
  id: number;
  name: string;
  color: string;
  sort_order: number;
}

export type RepeatRule = 'daily' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly';

export interface Item {
  id: number;
  title: string;
  category_id: number;
  course: string | null;
  /** 'YYYY-MM-DD' when all_day, otherwise an ISO-8601 UTC instant. */
  due_at: string | null;
  all_day: boolean;
  status: Status;
  priority: Priority;
  notes_md: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  repeat_rule: RepeatRule | null;
  /** Last day of the series ('YYYY-MM-DD'), or null. */
  repeat_until: string | null;
  /** The copy that was created when this one was finished. */
  repeat_next_id: number | null;
  attachment_count: number;
}

export type ItemPatch = Partial<
  Pick<Item, 'title' | 'category_id' | 'course' | 'due_at' | 'all_day' | 'status' | 'priority' | 'notes_md' | 'repeat_rule' | 'repeat_until'>
>;

export interface NewItem {
  title: string;
  category_id: number;
  course?: string | null;
  due_at?: string | null;
  all_day?: boolean;
}

export interface Settings {
  remindersEnabled: boolean;
  /** Timed items: 24 h before. All-day items: 09:00 the day before. */
  remindDayBefore: boolean;
  /** Timed items: 1 h before. All-day items: 09:00 on the day. */
  remindSameDay: boolean;
  lastBackupAt: string | null;
  /** Folder for the weekly automatic backup; null = off. */
  autoBackupDir: string | null;
  /** Ask "did you go?" when a class ends, for courses that count attendance. */
  remindClasses: boolean;
  /** Exam weeks, add/drop and withdrawal from the academic calendar. */
  remindAcademic: boolean;
  /** The sloth on empty pages. */
  showSloth: boolean;
  /** Letter grades of the user's university; null = the common Turkish scale. */
  gradeScale: { letter: string; from: number }[] | null;
  /** The first-run page was finished or skipped. */
  welcomed: boolean;
  /** Files on IEU Learn that were fetched or passed over; null = never used. */
  learnSeen: string[] | null;
}

export const DEFAULT_SETTINGS: Settings = {
  remindersEnabled: true,
  remindDayBefore: true,
  remindSameDay: true,
  lastBackupAt: null,
  autoBackupDir: null,
  remindClasses: true,
  remindAcademic: true,
  showSloth: true,
  gradeScale: null,
  welcomed: false,
  learnSeen: null,
};

/** Search fields contain MARK_START/MARK_END around matched words. */
export interface SearchHit {
  id: number;
  title: string | null;
  course: string | null;
  notes: string | null;
  /** Name of an attachment whose file name matched. */
  attachment?: string;
}

/** A journal page whose writing matched a search. */
export interface JournalHit {
  day: string;
  snippet: string;
}

export const MARK_START = '\u0002';
export const MARK_END = '\u0003';

export interface BackupManifest {
  app: string;
  format: number;
  schema_version: number;
  created_at: string;
  item_count: number;
  attachment_count: number;
}

export interface Course {
  id: number;
  name: string;
  title: string;
  color: string;
  instructor: string;
  term_start: string | null;
  term_end: string | null;
  sort_order: number;
  file_count: number;
  topic_count: number;
  topics_done: number;
}

export type SessionKind = 'lecture' | 'lab' | 'ps' | 'tutorial' | 'other';

export const SESSION_KIND_LABELS: Record<SessionKind, string> = {
  lecture: t('Lecture'),
  lab: t('Lab'),
  ps: 'PS',
  tutorial: t('Tutorial'),
  other: t('Other'),
};

/** A weekly class meeting. weekday: 0 = Monday … 6 = Sunday; times are local 'HH:MM'. */
export interface CourseSession {
  id: number;
  course_id: number;
  weekday: number;
  start_time: string;
  end_time: string;
  kind: SessionKind;
  location: string;
}

/** One concrete class on a concrete day, expanded from a weekly session. */
export interface ClassOccurrence {
  session: CourseSession;
  course: Course;
  day: string; // 'YYYY-MM-DD'
  start: Date;
  end: Date;
  /** Held instead of a class that fell on a day off, or arranged separately. */
  makeup?: boolean;
}

export interface AcademicEvent {
  id: number;
  title: string;
  kind: 'term_start' | 'term_end' | 'holiday' | 'makeup' | 'midterms' | 'finals' | 'add_drop' | 'withdrawal' | 'other';
  /** 'YYYY-MM-DD', both inclusive. */
  start_day: string;
  end_day: string;
  /** Holidays: classes stop at this time on the first day. Make-up days: only classes from then on. */
  start_time: string | null;
  /** Make-up days: the day whose timetable is held instead. */
  replaces_day: string | null;
  no_classes: number;
}

/** A class outside the weekly timetable, such as a make-up class. */
export interface ExtraClass {
  id: number;
  course_id: number;
  day: string;
  start_time: string;
  end_time: string;
  kind: SessionKind;
  location: string;
}

/** 'report' = missed with a medical report; whether that counts is up to the course's rule. */
export type AttendanceStatus = 'went' | 'missed' | 'report' | 'cancelled';

export interface AttendanceMark {
  id: number;
  course_id: number;
  day: string;
  start_time: string;
  end_time: string;
  kind: SessionKind;
  status: AttendanceStatus;
}

export interface AttendanceRule {
  course_id: number;
  /** Share of class hours that must be attended. */
  percent: number;
  /** A separate share for labs; null = labs count together with the rest. */
  lab_percent: number | null;
  /** 1 = a medical report still counts as absent. */
  reports_count: number;
  /** Hours missed before the app was used. */
  missed_before: number;
}

/** Everything about the semester besides courses and their timetable. */
export interface SchoolData {
  events: AcademicEvent[];
  extras: ExtraClass[];
  marks: AttendanceMark[];
  rules: Map<number, AttendanceRule>;
}

export interface GradePart {
  id: number;
  course_id: number;
  name: string;
  /** Percent of the course grade. */
  weight: number;
  /** Out of 100; null until it is known. */
  score: number | null;
  sort_order: number;
}

export interface Flashcard {
  annotation_id: number;
  question: string | null;
  /** JSON list of word numbers; null = chosen by the app. */
  hidden_words: string | null;
  skipped: number;
  due_day: string | null;
  interval_days: number;
  ease: number;
  reviews: number;
}

export type TopicStatus = 'todo' | 'studying' | 'done';

export interface CourseTopic {
  id: number;
  course_id: number;
  title: string;
  notes_md: string;
  status: TopicStatus;
  sort_order: number;
}

export interface CourseFile {
  id: number;
  course_id: number;
  topic_id: number | null;
  folder_id: number | null;
  original_name: string;
  stored_name: string;
  mime: string | null;
  size: number;
  hidden: number;
  added_at: string;
}

export interface CourseNote {
  id: number;
  course_id: number;
  title: string;
  body_md: string;
  sort_order: number;
  updated_at: string;
}

/** A file attached to one of the course's tasks, shown read-only in the library. */
export interface CourseTaskFile extends Attachment {
  item_title: string;
}

export type HighlightColor = 'yellow' | 'green' | 'pink' | 'blue';
export const HIGHLIGHT_COLORS: HighlightColor[] = ['yellow', 'green', 'pink', 'blue'];

export interface Annotation {
  id: number;
  file_ref: string;
  color: HighlightColor;
  starred: number;
  quote: string;
  prefix: string;
  suffix: string;
  location: number;
  position: number;
  note: string;
  created_at: string;
}

/** A starred quote plus enough about its file to open it again. */
export interface StarredQuote extends Annotation {
  file_name: string;
  file_kind: 'attachment' | 'course_file' | 'document';
  owner_id: number;
  stored_name: string;
  mime: string | null;
  course_id: number | null;
  course_name: string | null;
  item_title: string | null;
}

export interface CourseHit {
  kind: 'file' | 'topic' | 'note' | 'quote';
  course_id: number;
  course_name: string;
  label: string;
  target_id: number;
}

export interface Attachment {
  id: number;
  item_id: number;
  folder_id: number | null;
  original_name: string;
  stored_name: string;
  mime: string | null;
  size: number;
  added_at: string;
}

/** Where a folder lives: the Documents page, a course library, or a task's attachments. */
export type FolderPlace = { kind: 'documents' } | { kind: 'course'; id: number } | { kind: 'item'; id: number };

export interface Folder {
  id: number;
  course_id: number | null;
  item_id: number | null;
  /** null = top level. */
  parent_id: number | null;
  name: string;
}

/** A file on the Documents page (not tied to a course or task). */
export interface DocumentFile {
  id: number;
  folder_id: number | null;
  original_name: string;
  stored_name: string;
  mime: string | null;
  size: number;
  added_at: string;
}
