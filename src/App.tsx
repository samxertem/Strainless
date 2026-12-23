import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { exit, onBackButtonPress } from '@tauri-apps/api/app';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { BookOpen, FolderInput, ImagePlus, LoaderCircle, Paperclip, X } from 'lucide-react';
import * as db from './lib/db';
import * as coursesDb from './lib/courses';
import * as attendance from './lib/attendance';
import type { Category, Course, CourseHit, CourseSession, DocumentFile, Item, ItemPatch, NewItem, SchoolData, Settings } from './lib/types';
import { groupByBucket } from './lib/buckets';
import { dayDiff, formatLongDate, startOfWeek, toDateInput } from './lib/dates';
import { useNow, useTheme } from './lib/hooks';
import { useReminders } from './lib/reminders';
import { indexNewFiles, type FileTextHit } from './lib/fileText';
import { upcomingExams } from './lib/exams';
import { autoBackupDue, folderLabel, runAutoBackup } from './lib/autoBackup';
import { dismissNotice, noticeStore, showNotice } from './lib/notice';
import { documentPreview, stashFile, type PreviewFile } from './lib/files';
import { DEFAULT_SCALE } from './lib/grades';
import { language, settleLanguage, t, tn } from './lib/i18n';
import { classForCamera, type Incoming } from './lib/smartAdd';
import { open } from '@tauri-apps/plugin-dialog';
import { isAndroid, isMobile } from './lib/platform';
import { MobileNav } from './components/MobileNav';
import { Sidebar, sameView, type View } from './components/Sidebar';
import { QuickAdd } from './components/QuickAdd';
import { Dashboard } from './components/Dashboard';
import { FocusView } from './components/FocusView';
import { JournalView, MOOD_PHOTO_EXTENSIONS } from './components/JournalView';
import { CalendarView } from './components/CalendarView';
import { ItemListView } from './components/ItemListView';
import { CompletedView } from './components/CompletedView';
import { ItemDrawer } from './components/ItemDrawer';
import { CategoryManager } from './components/CategoryManager';
import { SearchPalette } from './components/SearchPalette';
import { SettingsDialog } from './components/SettingsDialog';
import { LearnDialog } from './components/LearnDialog';
import { SyncDialog } from './components/SyncDialog';
import { useSync, type Synced } from './lib/sync';
import { updateWidget, widgetData } from './lib/widget';
import { StarredList } from './components/StarredList';
import { ExamPrepView } from './components/ExamPrepView';
import { DocumentsView } from './components/DocumentsView';
import { importWithNotice, pickPaths } from './components/folders/transfer';
import { AskView } from './components/AskView';
import { AskBall } from './components/AskBall';
import { AttendanceView } from './components/attendance/AttendanceView';
import { MarkClasses } from './components/attendance/MarkClasses';
import { AcademicCalendarDialog } from './components/school/AcademicCalendarDialog';
import { ExamPhotoDialog, TimetablePhotoDialog } from './components/school/PhotoDialogs';
import { SyllabusDialog } from './components/school/SyllabusDialog';
import { SmartAdd, type Batch } from './components/SmartAdd';
import { Welcome } from './components/Welcome';
import { hideSloth, Sloth } from './components/Sloth';
import { Button } from './components/ui';
import { CourseView } from './components/course/CourseView';
import { CourseDialog } from './components/course/CourseDialog';
import { Preview } from './components/Preview';
import type { RowContext } from './components/ItemRow';
import { errorText } from './lib/errors';

type Dialog = 'categories' | 'settings' | 'sync' | 'learn' | 'search' | 'new-course' | 'edit-course' | null;

/** What a dragged file is hovering: "item:12" or "item:12:5" (its folder 5), "mood:2026-10-22",
 *  "course:3::" (library), "course:3:7:" (topic 7), "course:3::9" (library folder 9), "docs:" or
 *  "docs:4" (Documents, folder 4). A string, so repeated "over" events with the same target are no-ops. */
type DropKey = `item:${string}` | `mood:${string}` | `course:${string}` | `docs:${string}` | null;

const NO_SCHOOL: SchoolData = { events: [], extras: [], marks: [], rules: new Map() };

export default function App() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [sessions, setSessions] = useState<CourseSession[]>([]);
  const [school, setSchool] = useState<SchoolData>(NO_SCHOOL);
  const [settings, setSettings] = useState<Settings | null>(null);
  /** Files waiting for smart upload. */
  const [batches, setBatches] = useState<Batch[]>([]);
  /** The syllabus dialog: for which course, with text that was already read, and what to do once the course is known. */
  const [syllabus, setSyllabus] = useState<{ course: Course | null; text?: string; then?: (courseId: number) => void } | null>(null);
  const [academic, setAcademic] = useState<{ text?: string } | null>(null);
  const [photo, setPhoto] = useState<{ kind: 'exams' | 'timetable'; file: Incoming } | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [needsRestart, setNeedsRestart] = useState(false);
  const [view, setView] = useState<View>({ kind: 'dashboard' });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  /** The sidebar, opened over the page on a narrow window. */
  const [menuOpen, setMenuOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [dropKey, setDropKey] = useState<DropKey>(null);
  /** Where a drop would land, in words ("CE 477 › Week 3"), from the target's data-drop-label. */
  const [dropLabel, setDropLabel] = useState<string | null>(null);
  const [documentsVersion, setDocumentsVersion] = useState(0);
  const [openDocument, setOpenDocument] = useState<PreviewFile | null>(null);
  const notice = useSyncExternalStore(noticeStore.subscribe, noticeStore.get);
  const [attachmentsVersion, setAttachmentsVersion] = useState(0);
  const [journalVersion, setJournalVersion] = useState(0);
  const [courseVersion, setCourseVersion] = useState(0);
  /** A search result inside a file: open it at that page and mark the words. */
  const [textHit, setTextHit] = useState<{ hit: FileTextHit; query: string } | null>(null);
  const lastNonFocusView = useRef<View>({ kind: 'dashboard' });
  /** Earlier views, for Android's back button. */
  const viewHistory = useRef<View[]>([]);
  const quickAddRef = useRef<HTMLInputElement>(null);
  const theme = useTheme();
  const now = useNow();
  const todayKey = toDateInput(now);

  const languageSettled = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const [cats, its, crs, sess, events, extras, marks, rules] = await Promise.all([
        db.listCategories(), db.listItems(), coursesDb.listCourses(), coursesDb.listSessions(),
        attendance.listEvents(), attendance.listExtras(), attendance.listMarks(), attendance.listRules(),
      ]);
      if (!languageSettled.current) {
        languageSettled.current = true;
        if (!settleLanguage(its.length > 0 || crs.length > 0)) return;
        await db.translateCategories(language);
        setCategories(await db.listCategories());
      } else setCategories(cats);
      setItems(its);
      setCourses(crs);
      setSessions(sess);
      setSchool({ events, extras, marks, rules: new Map(rules.map((r) => [r.course_id, r])) });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    const start = () => {
      void refresh();
      db.loadSettings().then((s) => { hideSloth(!s.showSloth); setSettings(s); }, (e) => setError(errorText(e)));
    };
    // A restored backup from an older version is only updated when the app opens, and can't be used before that.
    db.schemaStatus().then((s) => (s.current < s.latest ? setNeedsRestart(true) : start()), start);
  }, [refresh]);

  /** Every mutation goes through here: run it, surface any error, reload state. */
  const run = useCallback(
    async (op: () => Promise<unknown>) => {
      try {
        await op();
      } catch (e) {
        setError(errorText(e));
      }
      await refresh();
    },
    [refresh],
  );

  const showError = useCallback((message: string) => setError(message), []);

  useSync(loaded, useCallback(({ peer, report, paired }: Synced) => {
    if (report.changed + report.files === 0) return;
    void db.translateCategories(language).then(refresh);
    for (const bump of [setAttachmentsVersion, setJournalVersion, setCourseVersion, setDocumentsVersion]) bump((v) => v + 1);
    if (!paired) showNotice(tn(report.changed + report.files, '1 change from {peer}', '{n} changes from {peer}', { peer }));
  }, [refresh]));

  const viewRef = useRef(view);
  viewRef.current = view;
  const navigate = useCallback((next: View) => {
    setMenuOpen(false);
    const current = viewRef.current;
    if (sameView(current, next)) return;
    if (current.kind !== 'focus') lastNonFocusView.current = current;
    viewHistory.current = [...viewHistory.current.slice(-49), current];
    viewRef.current = next;
    setView(next);
  }, []);

  // Through a ref, so a patch from async work (a finished backup) never overwrites newer settings.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const updateSettings = useCallback((patch: Partial<Settings>) => {
    const current = settingsRef.current;
    if (!current) return;
    const next = { ...current, ...patch };
    hideSloth(!next.showSloth);
    settingsRef.current = next;
    setSettings(next);
    db.saveSettings(next).catch((e) => setError(errorText(e)));
  }, []);

  // Weekly automatic backup, shortly after launch so it doesn't slow down opening the app.
  // A failure is reported once and retried on the next launch, not every minute.
  const [backupRunning, setBackupRunning] = useState(false);
  const autoBackupFailed = useRef(false);
  useEffect(() => {
    if (!loaded || !settings || backupRunning || autoBackupFailed.current || !autoBackupDue(settings, now)) return;
    const dir = settings.autoBackupDir!;
    const timer = window.setTimeout(() => {
      setBackupRunning(true);
      runAutoBackup(dir)
        .then((m) => updateSettings({ lastBackupAt: m.created_at }))
        .catch((e) => {
          autoBackupFailed.current = true;
          setError(t('The weekly backup couldn’t be saved to {dir}: {e}. Strainless will try again next time it opens.', { dir: folderLabel(dir), e: errorText(e) }));
        })
        .finally(() => setBackupRunning(false));
    }, 15_000);
    return () => window.clearTimeout(timer);
  }, [loaded, settings, now, backupRunning, updateSettings]);

  // App-wide shortcuts. Modals handle their own Escape (capture phase), so here it
  // closes the item panel first, then leaves Today mode.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'n') {
        e.preventDefault();
        setDialog(null);
        if (['focus', 'journal', 'starred', 'prep', 'documents', 'ask', 'attendance'].includes(view.kind)) navigate({ kind: 'dashboard' });
        if (view.kind === 'course') navigate({ ...view, tab: 'tasks' });
        requestAnimationFrame(() => quickAddRef.current?.focus());
      } else if (mod && key === 'k') {
        e.preventDefault();
        setDialog((d) => (d === 'search' ? null : 'search'));
      } else if (mod && key === ',') {
        e.preventDefault();
        setDialog('settings');
      } else if (e.key === 'Escape' && dialog === null) {
        if (selectedId !== null) {
          e.preventDefault();
          setSelectedId(null);
        } else if (askOpen) {
          e.preventDefault();
          setAskOpen(false);
        } else if (view.kind === 'focus' && e.isTrusted) navigate(lastNonFocusView.current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, selectedId, askOpen, view, navigate]);

  // Android's back button closes whatever is on top, then goes back a page, then leaves the app.
  // Everything that opens already closes on Escape and marks the key as used, so send one.
  const goBack = useRef(() => {});
  goBack.current = () => {
    if (menuOpen) return setMenuOpen(false);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    if (!document.body.dispatchEvent(escape)) return;
    const previous = viewHistory.current.pop();
    if (previous) setView(previous);
    else if (view.kind !== 'dashboard') setView({ kind: 'dashboard' });
    else void exit(0);
  };
  useEffect(() => {
    if (!isAndroid) return;
    const listener = onBackButtonPress(() => goBack.current());
    return () => void listener.then((l) => l.unregister());
  }, []);

  // ---- drag and drop files from Explorer/Finder ----
  const handleDrop = useRef<(target: DropKey, paths: string[]) => void>(() => {});
  handleDrop.current = (target, paths) => {
    if (target?.startsWith('mood:')) {
      const day = target.slice(5);
      const photo = paths.find((p) => MOOD_PHOTO_EXTENSIONS.includes(p.split('.').pop()?.toLowerCase() ?? ''));
      if (!photo) {
        setError(t('Mood photos need to be JPG, PNG, WebP or GIF. (iPhone HEIC photos: export or share them as JPG first.)'));
        return;
      }
      db.setMoodPhoto(day, photo).then(() => setJournalVersion((v) => v + 1), (e) => setError(errorText(e)));
    } else if (target?.startsWith('course:')) {
      const [, courseId, topicId, folderId] = target.split(':');
      void run(() => importWithNotice({ kind: 'course', id: Number(courseId) }, paths, {
        topicId: topicId ? Number(topicId) : null, folderId: folderId ? Number(folderId) : null,
      })).then(() => setCourseVersion((v) => v + 1));
    } else if (target?.startsWith('item:')) {
      const [, itemId, folderId] = target.split(':');
      setSelectedId(Number(itemId));
      void run(() => importWithNotice({ kind: 'item', id: Number(itemId) }, paths, { folderId: folderId ? Number(folderId) : null }))
        .then(() => setAttachmentsVersion((v) => v + 1));
    } else if (target?.startsWith('docs:')) {
      const folderId = target.slice(5);
      void run(() => importWithNotice({ kind: 'documents' }, paths, { folderId: folderId ? Number(folderId) : null }))
        .then(() => setDocumentsVersion((v) => v + 1));
    } else addSmart(paths);
  };

  const addSmart = useCallback((paths: string[]) => {
    if (paths.length) setBatches((all) => [...all, { id: (all[all.length - 1]?.id ?? 0) + 1, paths }]);
  }, []);
  // Android: files shared from WhatsApp, Drive or the browser, also while the app was already open.
  useEffect(() => {
    if (!isAndroid || !loaded) return;
    const take = () => {
      if (document.visibilityState === 'visible') void invoke<string[]>('take_shared').then(addSmart, (e) => setError(errorText(e)));
    };
    take();
    document.addEventListener('visibilitychange', take);
    window.addEventListener('focus', take);
    return () => {
      document.removeEventListener('visibilitychange', take);
      window.removeEventListener('focus', take);
    };
  }, [loaded, addSmart]);

  // Android's home screen widget. Not on every tick of `now`: it moves on by itself.
  useEffect(() => {
    if (!isAndroid || !loaded) return;
    const timer = window.setTimeout(() => {
      updateWidget(widgetData(items, courses, sessions, school, new Date())).catch((e) => console.error('widget', e));
    }, 800);
    return () => window.clearTimeout(timer);
  }, [loaded, items, courses, sessions, school]);

  const pickFiles = () => {
    setMenuOpen(false);
    void pickPaths('files', t('Choose files to add')).then(addSmart, (e) => setError(errorText(e)));
  };
  const schoolChanged = () => { void refresh(); setCourseVersion((v) => v + 1); setDocumentsVersion((v) => v + 1); };
  const pickSchedule = (wanted: 'exams' | 'timetable') => {
    void open({ multiple: false, title: t('Choose the photo or screenshot'), filters: [{ name: t('Pictures'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }] })
      .then((path) => { if (typeof path === 'string') setBatches((all) => [...all, { id: (all[all.length - 1]?.id ?? 0) + 1, paths: [path], wanted }]); }, (e) => setError(errorText(e)));
  };
  /** The name carries the time, so the timetable can tell which class the photo is from. */
  const addPhoto = async (file: File | undefined) => {
    if (!file) return;
    const n = new Date();
    const name = `${t('Board')} ${toDateInput(n)} ${String(n.getHours()).padStart(2, '0')}.${String(n.getMinutes()).padStart(2, '0')}.${file.type === 'image/png' ? 'png' : 'jpg'}`;
    try {
      addSmart([await stashFile(name, new Uint8Array(await file.arrayBuffer()))]);
    } catch (e) {
      setError(errorText(e));
    }
  };

  useEffect(() => {
    // The webview reports physical pixels; elementFromPoint wants CSS pixels.
    const targetAt = (pos: { x: number; y: number }): { key: DropKey; label: string | null } => {
      const el = document.elementFromPoint(pos.x / devicePixelRatio, pos.y / devicePixelRatio);
      const target = el?.closest<HTMLElement>('[data-drop-item],[data-drop-mood],[data-drop-course],[data-drop-docs]');
      if (!target) return { key: null, label: null };
      const { dropMood, dropCourse, dropTopic, dropFolder, dropDocs, dropItem, dropLabel } = target.dataset;
      const label = dropLabel ?? null;
      if (dropMood) return { key: `mood:${dropMood}`, label };
      if (dropCourse) return { key: `course:${Number(dropCourse)}:${dropTopic ?? ''}:${dropFolder ?? ''}`, label };
      if (dropDocs !== undefined) return { key: `docs:${dropDocs}`, label };
      return { key: dropFolder ? `item:${Number(dropItem)}:${dropFolder}` : `item:${Number(dropItem)}`, label };
    };
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        if (payload.type === 'enter' || payload.type === 'over') {
          const { key, label } = targetAt(payload.position);
          setDragActive(true);
          setDropKey(key);
          setDropLabel(label);
        } else {
          setDragActive(false);
          setDropKey(null);
          setDropLabel(null);
          if (payload.type === 'drop' && payload.paths.length > 0) handleDrop.current(targetAt(payload.position).key, payload.paths);
        }
      })
      .then((fn) => (disposed ? fn() : (unlisten = fn))); // StrictMode may unmount before this resolves
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // ---- derived data ----
  const categoriesById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const coursesById = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const activeItems = useMemo(() => items.filter((i) => i.status !== 'done'), [items]);
  const groups = useMemo(() => groupByBucket(activeItems, now), [activeItems, now]);
  const courseOpenCounts = useMemo(() => {
    const open = new Map<string, number>();
    for (const i of activeItems) if (i.course) open.set(i.course, (open.get(i.course) ?? 0) + 1);
    return open;
  }, [activeItems]);
  const courseNames = useMemo(() => courses.map((c) => c.name), [courses]);
  const { activeCounts, totalCounts } = useMemo(() => {
    const activeCounts = new Map<number, number>();
    const totalCounts = new Map<number, number>();
    for (const i of items) {
      totalCounts.set(i.category_id, (totalCounts.get(i.category_id) ?? 0) + 1);
      if (i.status !== 'done') activeCounts.set(i.category_id, (activeCounts.get(i.category_id) ?? 0) + 1);
    }
    return { activeCounts, totalCounts };
  }, [items]);
  // Keyed on the date, not `now`, so it recomputes when the day changes rather than every minute.
  const classesToday = useMemo(() => {
    const day = new Date(`${todayKey}T00:00`);
    return coursesDb.classesBetween(sessions, courses, day, day, school);
  }, [sessions, courses, school, todayKey]);
  const eventsToday = useMemo(() => school.events.filter((e) => e.start_day <= todayKey && todayKey <= e.end_day), [school.events, todayKey]);
  const unmarkedCount = useMemo(
    () => attendance.classesToMark(courses, school.rules, { sessions, ...school }, school.marks, now).length,
    [courses, sessions, school, now],
  );

  const examCount = useMemo(() => upcomingExams(items, categoriesById, now).length, [items, categoriesById, now]);

  useReminders(useMemo(() => ({ items, categoriesById, courses, sessions, school }), [items, categoriesById, courses, sessions, school]), settings, now);

  // Read new PDFs and slides into the search index in the background, a few seconds
  // after launch and whenever the number of files changes.
  const fileCount = useMemo(
    () => courses.reduce((n, c) => n + c.file_count, 0) + items.reduce((n, i) => n + i.attachment_count, 0),
    [courses, items],
  );
  useEffect(() => {
    if (!loaded) return;
    const timer = window.setTimeout(indexNewFiles, 4000);
    return () => window.clearTimeout(timer);
  }, [loaded, fileCount]);

  // Leave views whose category or course no longer exists.
  useEffect(() => {
    if (!loaded) return;
    if (view.kind === 'category' && !categoriesById.has(view.id)) setView({ kind: 'dashboard' });
    if (view.kind === 'course' && !coursesById.has(view.id)) setView({ kind: 'dashboard' });
  }, [view, categoriesById, coursesById, loaded]);

  const selected = items.find((i) => i.id === selectedId) ?? null;
  const addItem = (input: NewItem) => run(() => db.createItem(input));
  /** The dashboard only lists dated tasks, so say where one without a date went. */
  const addFromPage = async (input: NewItem) => {
    await addItem(input);
    if (!input.due_at && view.kind === 'dashboard') showNotice(t('Added. It has no date, so you’ll find it under All items.'));
  };
  const saveItem = (id: number) => (patch: ItemPatch) => void run(() => db.updateItem(id, patch));
  const toggleDone = (item: Item) =>
    void run(() => db.updateItem(item.id, { status: item.status === 'done' ? 'todo' : 'done' }));
  const openCourse = (id: number) => navigate({ kind: 'course', id, tab: 'topics' });

  const dropTargetId = dropKey?.startsWith('item:') ? Number(dropKey.split(':')[1]) : null;
  const ctx: RowContext = { categoriesById, now, selectedId, dropTargetId, onOpen: setSelectedId, onToggleDone: toggleDone };
  const backupAgeDays =
    settings && items.length > 0
      ? settings.lastBackupAt ? dayDiff(new Date(settings.lastBackupAt), now) : null
      : undefined;
  const currentCourse = view.kind === 'course' ? coursesById.get(view.id) : undefined;

  const scale = settings?.gradeScale ?? DEFAULT_SCALE;
  const askAttendance = unmarkedCount > 0 && (
    <MarkClasses courses={courses} sessions={sessions} school={school} now={now} onChanged={() => void refresh()} onError={showError} />
  );
  const isNew = settings !== null && !settings.welcomed && courses.length === 0 && items.length === 0;

  // ---- current view ----
  // The Ask page is the same conversation, and the welcome page has nothing to ask about yet.
  const hasBall = loaded && view.kind !== 'ask' && !(isNew && view.kind === 'dashboard');
  const askView = (compact: boolean) => (
    <AskView compact={compact} items={items} categoriesById={categoriesById} courses={courses} sessions={sessions} school={school} scale={scale} now={now}
      onOpenItem={setSelectedId} onOpenCourse={(id, tab) => navigate({ kind: 'course', id, tab })}
      onOpenCalendar={() => navigate({ kind: 'calendar' })} onSearch={() => setDialog('search')} onError={showError} />
  );

  let page: ReactNode;
  if (isNew && view.kind === 'dashboard') {
    page = (
      <Welcome onAddCourse={() => setDialog('new-course')} onSyllabus={() => setSyllabus({ course: null })} onCalendar={() => setAcademic({})}
        onSync={() => setDialog('sync')} onRestore={() => setDialog('settings')} onSkip={() => updateSettings({ welcomed: true })} />
    );
  } else if (view.kind === 'ask') {
    page = askView(false);
  } else if (view.kind === 'attendance') {
    page = (
      <AttendanceView courses={courses} sessions={sessions} school={school} now={now}
        onOpenCourse={(id) => navigate({ kind: 'course', id, tab: 'attendance' })} onChanged={() => void refresh()} onError={showError} />
    );
  } else if (view.kind === 'focus') {
    page = (
      <FocusView classesToday={classesToday} onOpenCourse={openCourse} events={eventsToday} ask={askAttendance}
        onPhoto={isMobile && classForCamera({ courses, sessions, school, now }) ? () => cameraRef.current?.click() : undefined} groups={groups} items={items} categories={categories}
        categoriesById={categoriesById} now={now} onOpen={setSelectedId} onToggleDone={toggleDone} onAdd={addItem}
        onExit={() => navigate(lastNonFocusView.current)} />
    );
  } else if (view.kind === 'journal') {
    page = (
      <JournalView day={view.day} todayKey={todayKey} onDayChange={(day) => navigate({ kind: 'journal', day })}
        refreshKey={journalVersion} moodDropActive={dropKey === `mood:${view.day}`} onError={setError} />
    );
  } else if (view.kind === 'course') {
    page = currentCourse ? (
      <CourseView
        key={currentCourse.id}
        course={currentCourse}
        sessions={sessions.filter((s) => s.course_id === currentCourse.id)}
        items={items}
        categories={categories}
        courseNames={courseNames}
        ctx={ctx}
        tab={view.tab}
        noteId={view.noteId}
        onTab={(tab) => navigate({ kind: 'course', id: currentCourse.id, tab })}
        refreshKey={courseVersion}
        dropKey={dropKey}
        quickAddRef={quickAddRef}
        school={school}
        scale={scale}
        onScale={(gradeScale) => updateSettings({ gradeScale })}
        onReadSyllabus={() => setSyllabus({ course: currentCourse })}
        onEdit={() => setDialog('edit-course')}
        onAddItem={addItem}
        onChanged={() => void refresh()}
        onError={showError}
      />
    ) : null;
  } else if (view.kind === 'documents') {
    page = (
      <DocumentsView folderId={view.folderId ?? null} onFolder={(folderId) => navigate({ kind: 'documents', folderId })}
        refreshKey={documentsVersion} dropKey={dropKey} onError={showError} />
    );
  } else if (view.kind === 'prep') {
    page = (
      <ExamPrepView items={items} categoriesById={categoriesById} courses={courses} now={now} onOpenItem={setSelectedId} onReadPhoto={() => pickSchedule('exams')}
        onOpenCourse={openCourse} onChanged={() => void refresh()} onError={showError} />
    );
  } else if (view.kind === 'starred') {
    page = (
      <div className="mx-auto max-w-4xl px-8 py-8 max-md:px-4 max-md:py-5">
        <header className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{t('Starred')}</h1>
          <p className="mt-0.5 text-sm text-muted">{t('The lines worth remembering, from every slide deck, PDF and document.')}</p>
        </header>
        <StarredList emptyText={t('Nothing starred yet. Open slides or a PDF, select a sentence and press ★.')} />
      </div>
    );
  } else {
    let title: string;
    let subtitle: string;
    let body: ReactNode;
    const openCount = (list: Item[]) => t('{n} open', { n: list.filter((i) => i.status !== 'done').length });

    switch (view.kind) {
      case 'dashboard': {
        const weekStart = startOfWeek(now).toISOString();
        const doneThisWeek = items.filter((i) => i.status === 'done' && (i.completed_at ?? '') >= weekStart).length;
        title = formatLongDate(now);
        subtitle = [
          t('{n} today', { n: groups.today.length }),
          t('{n} more this week', { n: groups.thisWeek.length }),
          groups.overdue.length > 0 && t('{n} from earlier', { n: groups.overdue.length }),
          classesToday.length > 0 && tn(classesToday.length, '1 class today', '{n} classes today'),
          doneThisWeek > 0 && t('{doneThisWeek} done this week ✓', { doneThisWeek }),
        ].filter(Boolean).join(' · ');
        body = <>{askAttendance}<Dashboard groups={groups} ctx={ctx} /></>;
        break;
      }
      case 'calendar':
        title = t('Calendar');
        subtitle = sessions.length ? t('Deadlines and classes. Pick a day to see or add what’s due') : t('Pick a day to see or add what’s due');
        body = (
          <CalendarView items={items} categories={categories} courses={courses} sessions={sessions} school={school} onAcademicCalendar={() => setAcademic({})} onReadTimetable={() => pickSchedule('timetable')} ctx={ctx}
            onAdd={addItem} onOpenCourse={openCourse} />
        );
        break;
      case 'completed': {
        title = t('Completed');
        const n = items.length - activeItems.length;
        subtitle = n === 0 ? t('Nothing yet') : t("{n} finished. Look how far you've come.", { n });
        body = <CompletedView items={items} ctx={ctx} />;
        break;
      }
      default: {
        const list =
          view.kind === 'all' ? items
          : view.kind === 'waiting' ? items.filter((i) => i.status === 'waiting')
          : items.filter((i) => i.category_id === view.id);
        title = view.kind === 'all' ? t('All items') : view.kind === 'waiting' ? t('Waiting') : (categoriesById.get(view.id)?.name ?? '');
        subtitle = view.kind === 'waiting' ? t('Blocked on someone else: follow up when it’s been too long') : openCount(list);
        body = (
          <ItemListView
            key={JSON.stringify(view)} // fresh filters per view
            items={list}
            ctx={ctx}
            categories={categories}
            courses={courseNames}
            fixed={{ category: view.kind === 'category' }}
            emptyText={view.kind === 'waiting' ? t('Not waiting on anyone. Nice.') : t('Nothing here yet. Add something above.')}
          />
        );
      }
    }

    page = (
      <div className={`mx-auto px-8 py-8 max-md:px-4 max-md:py-5 ${view.kind === 'calendar' ? 'max-w-6xl' : 'max-w-3xl'}`}>
        <header className="mb-5">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          <p className="mt-0.5 text-sm text-muted">{subtitle}</p>
        </header>
        <QuickAdd categories={categories} inputRef={quickAddRef} onAdd={addFromPage}
          preferredCategoryId={view.kind === 'category' ? view.id : null} course={null} onFiles={pickFiles} />
        {loaded && body}
      </div>
    );
  }

  const dropItem = dropTargetId !== null ? items.find((i) => i.id === dropTargetId) : undefined;
  const dropCourse = dropKey?.startsWith('course:') ? coursesById.get(Number(dropKey.split(':')[1])) : undefined;

  const pickCourseHit = (hit: CourseHit) => {
    setDialog(null);
    const tab = hit.kind === 'file' ? 'library' : hit.kind === 'note' ? 'notes' : 'topics';
    navigate({ kind: 'course', id: hit.course_id, tab, noteId: hit.kind === 'note' ? hit.target_id : undefined });
  };

  if (needsRestart) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <Sloth pose="happy" size={170} />
        <h1 className="mt-4 font-serif text-3xl text-ink">{t('Your backup is back')}</h1>
        <p className="mt-2 max-w-sm text-sm text-muted">{t('It’s from an earlier version. Close Strainless and open it again, and everything will be there.')}</p>
        <div className="mt-6"><Button variant="primary" onClick={() => void invoke('end_process')}>{t('Close now')}</Button></div>
      </div>
    );
  }

  return (
    <div className="flex h-full max-md:flex-col">
      {menuOpen && <div className="fixed inset-0 z-40 bg-black/30 md:hidden" onClick={() => setMenuOpen(false)} />}
      {(view.kind !== 'focus' || menuOpen) && (
        <Sidebar
          open={menuOpen}
          view={view}
          onNavigate={navigate}
          categories={categories}
          activeCounts={activeCounts}
          courses={courses}
          courseOpenCounts={courseOpenCounts}
          unmarkedCount={unmarkedCount}
          onAddFiles={pickFiles}
          onLearn={!isMobile && settings?.learnSeen ? () => setDialog('learn') : undefined}
          onAddCourse={() => { setMenuOpen(false); setDialog('new-course'); }}
          overdueCount={groups.overdue.length}
          waitingCount={activeItems.filter((i) => i.status === 'waiting').length}
          activeCount={activeItems.length}
          focusCount={groups.today.length}
          examCount={examCount}
          todayKey={todayKey}
          backupAgeDays={backupAgeDays}
          backupRunning={backupRunning}
          themePref={theme.pref}
          onCycleTheme={theme.cycle}
          onSearch={() => { setMenuOpen(false); setDialog('search'); }}
          onSettings={() => { setMenuOpen(false); setDialog('settings'); }}
          onManageCategories={() => { setMenuOpen(false); setDialog('categories'); }}
          onOpenDataFolder={() => void run(db.openDataFolder)}
        />
      )}

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <main className={`min-h-0 flex-1 overflow-y-auto ${hasBall ? 'md:pb-14' : ''}`}>{loaded && page}</main>
        {hasBall && (
          <AskBall open={askOpen} onToggle={() => setAskOpen((o) => !o)}>{askView(true)}</AskBall>
        )}
      </div>
      <MobileNav view={view} onNavigate={navigate} onMenu={() => setMenuOpen(true)} />

      {selected && (
        <ItemDrawer
          key={selected.id}
          item={selected}
          categories={categories}
          courses={courseNames}
          onSave={saveItem(selected.id)}
          onDelete={() => {
            setSelectedId(null);
            void run(() => db.deleteItem(selected.id));
          }}
          onClose={() => setSelectedId(null)}
          onAttachmentsChanged={() => void refresh()}
          attachmentsRefreshKey={attachmentsVersion}
          isDropTarget={dropTargetId === selected.id}
          dropKey={dropKey}
          onError={showError}
        />
      )}

      {dialog === 'categories' && (
        <CategoryManager categories={categories} itemCounts={totalCounts} run={run} onClose={() => setDialog(null)} />
      )}
      {(dialog === 'new-course' || (dialog === 'edit-course' && currentCourse)) && (
        <CourseDialog
          course={dialog === 'edit-course' ? currentCourse : undefined}
          sessions={dialog === 'edit-course' && currentCourse ? sessions.filter((s) => s.course_id === currentCourse.id) : []}
          existingCount={courses.length}
          onClose={() => setDialog(null)}
          onSaved={(id) => {
            setDialog(null);
            void refresh().then(() => navigate({ kind: 'course', id, tab: view.kind === 'course' ? view.tab : 'topics' }));
          }}
          onDeleted={() => {
            setDialog(null);
            navigate({ kind: 'dashboard' });
            void refresh();
          }}
        />
      )}
      {dialog === 'search' && (
        <SearchPalette items={items} categoriesById={categoriesById} now={now} onClose={() => setDialog(null)}
          onPick={(id) => {
            setDialog(null);
            setSelectedId(id);
          }}
          onPickJournal={(day) => {
            setDialog(null);
            navigate({ kind: 'journal', day });
          }}
          onPickCourse={pickCourseHit}
          onPickFileText={(hit, query) => {
            setDialog(null);
            setTextHit({ hit, query });
          }}
          onPickDocument={(doc: DocumentFile) => {
            setDialog(null);
            navigate({ kind: 'documents', folderId: doc.folder_id });
            setOpenDocument(documentPreview(doc));
          }} />
      )}
      {textHit && (
        <Preview files={[textHit.hit.file]} index={0} onIndexChange={() => {}} initialLocation={textHit.hit.location}
          findText={textHit.query} onClose={() => setTextHit(null)} />
      )}
      {openDocument && (
        <Preview files={[openDocument]} index={0} onIndexChange={() => {}} onClose={() => setOpenDocument(null)} />
      )}
      {dialog === 'settings' && settings && (
        <SettingsDialog settings={settings} onChange={updateSettings} themePref={theme.pref} onThemeChange={theme.setPref}
          items={items} categoriesById={categoriesById} courses={courses} sessions={sessions} school={school} onSync={() => setDialog('sync')} onLearn={() => setDialog('learn')} onClose={() => setDialog(null)} />
      )}
      {dialog === 'learn' && settings && (
        <LearnDialog courses={courses} events={school.events} settings={settings} onChange={updateSettings} onChanged={schoolChanged} onError={showError} onClose={() => setDialog(null)} />
      )}
      {dialog === 'sync' && <SyncDialog onClose={() => setDialog(null)} />}

      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden"
        onChange={(e) => { void addPhoto(e.target.files?.[0]); e.target.value = ''; }} />
      <SmartAdd batches={batches} context={{ courses, sessions, school, now }} categories={categories}
        onSyllabus={(file, course, then) => setSyllabus({ course, text: file.text, then })}
        onCalendar={(file) => setAcademic({ text: file.calendarText })}
        onExams={(file) => setPhoto({ kind: 'exams', file })} onTimetable={(file) => setPhoto({ kind: 'timetable', file })}
        onChanged={() => { void refresh(); setCourseVersion((v) => v + 1); setDocumentsVersion((v) => v + 1); }} onError={showError} />
      {syllabus && (
        <SyllabusDialog course={syllabus.course} courses={courses} categories={categories} events={school.events} rules={school.rules} initialText={syllabus.text}
          onClose={() => setSyllabus(null)}
          onSaved={(id, isNewCourse) => {
            syllabus.then?.(id);
            setSyllabus(null);
            setCourseVersion((v) => v + 1);
            void refresh().then(() => {
              navigate({ kind: 'course', id, tab: 'topics' });
              if (isNewCourse) setDialog('edit-course'); // a syllabus rarely says when the classes are
            });
          }} />
      )}
      {photo?.kind === 'exams' && (
        <ExamPhotoDialog file={photo.file} exams={photo.file.exams ?? []} items={items} categories={categories} courses={courses} events={school.events}
          onChanged={schoolChanged} onError={showError} onClose={() => setPhoto(null)} />
      )}
      {photo?.kind === 'timetable' && (
        <TimetablePhotoDialog file={photo.file} classes={photo.file.classes ?? []} sessions={sessions} courses={courses} events={school.events}
          onChanged={schoolChanged} onError={showError} onClose={() => setPhoto(null)} />
      )}
      {academic && (
        <AcademicCalendarDialog school={school} courses={courses} now={now} initialText={academic.text}
          onChanged={() => void refresh()} onClose={() => setAcademic(null)} />
      )}

      {dragActive && (
        <div className="pointer-events-none fixed top-4 left-1/2 z-[70] flex -translate-x-1/2 items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm text-canvas shadow-xl">
          {dropKey?.startsWith('mood:') ? (
            <><ImagePlus size={14} /> {t('Set as the day’s mood photo')}</>
          ) : dropLabel ? (
            <><FolderInput size={14} /> {t('Add to {place}', { place: dropLabel })}</>
          ) : dropCourse ? (
            <><BookOpen size={14} /> {t('Add to {place}', { place: dropCourse.name })}</>
          ) : dropItem ? (
            <><Paperclip size={14} /> {t('Attach to {place}', { place: dropItem.title })}</>
          ) : (
            <><Paperclip size={14} /> {t('Drop it anywhere. Strainless finds the right place.')}</>
          )}
        </div>
      )}

      {notice && (
        <div className="fixed right-5 bottom-20 z-[75] flex max-w-md max-md:right-4 max-md:left-4 items-center gap-2.5 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm text-ink shadow-lg">
          {notice.busy && <LoaderCircle size={15} className="shrink-0 animate-spin text-accent" />}
          <span className="min-w-0 flex-1 break-words">{notice.text}</span>
          {notice.actions.map((a) => (
            <button key={a.label} type="button" onClick={() => { dismissNotice(); a.run(); }} className="shrink-0 font-medium text-accent pointer-coarse:py-1.5">{a.label}</button>
          ))}
          {!notice.busy && (
            <button type="button" onClick={dismissNotice} className="text-muted hover:text-ink"><X size={14} /></button>
          )}
        </div>
      )}

      {error && (
        <div className="fixed bottom-5 left-1/2 z-[80] flex max-w-xl max-md:bottom-20 max-md:w-[calc(100%-2rem)] -translate-x-1/2 items-start gap-3 rounded-xl border border-line bg-danger-soft px-4 py-3 text-sm text-ink shadow-lg">
          <span className="flex-1 break-words">{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-muted hover:text-ink">
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
