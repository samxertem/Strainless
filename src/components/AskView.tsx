import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpen, CalendarDays, ListTodo, SendHorizontal, Star } from 'lucide-react';
import type { Category, Course, CourseFile, CourseSession, CourseTopic, GradePart, Item, SchoolData, StarredQuote } from '../lib/types';
import { ask, languageOf, suggestedQuestions, type Answer, type AskData, type Source } from '../lib/ask';
import { listStarred } from '../lib/annotations';
import { listAllCourseFiles, listAllTopics } from '../lib/courses';
import { courseFilePreview, type PreviewFile } from '../lib/files';
import { listAllGradeParts, type GradeStep } from '../lib/grades';
import { language, t } from '../lib/i18n';
import { isMobile } from '../lib/platform';
import type { CourseTab } from './course/CourseView';
import { FileIcon } from './FileIcon';
import { Preview } from './Preview';
import { Sloth, slothHidden } from './Sloth';
import { starredPreview } from './StarredList';
import { errorText } from '../lib/errors';

interface Props {
  items: Item[];
  categoriesById: Map<number, Category>;
  courses: Course[];
  sessions: CourseSession[];
  school: SchoolData;
  scale: GradeStep[];
  now: Date;
  onOpenItem: (id: number) => void;
  onOpenCourse: (id: number, tab: CourseTab) => void;
  onOpenCalendar: () => void;
  onSearch: () => void;
  onError: (message: string) => void;
  /** In the small window instead of on its own page. */
  compact?: boolean;
}

interface Loaded {
  topics: CourseTopic[];
  files: CourseFile[];
  starred: StarredQuote[];
  grades: GradePart[];
}

/** The conversation stays while you look at something else, and is gone when the app closes. */
let conversation: { question: string; answer: Answer }[] = [];
const SOURCES_SHOWN = 6;

export function AskView(p: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [talk, setTalk] = useState(conversation);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<{ file: PreviewFile; annotationId?: number } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const { onError } = p;

  const load = useCallback(async () => {
    try {
      const [topics, files, starred, grades] = await Promise.all([listAllTopics(), listAllCourseFiles(), listStarred(), listAllGradeParts()]);
      setLoaded({ topics, files, starred, grades });
    } catch (e) {
      onError(errorText(e));
    }
  }, [onError]);
  useEffect(() => { void load(); }, [load, p.courses]);
  useEffect(() => {
    void end.current?.scrollIntoView({ block: 'end' }); // a promise in newer webviews, so it must not be returned
  }, [talk]);

  if (!loaded) return null;
  const data: AskData = {
    ...loaded, items: p.items, categoriesById: p.categoriesById, courses: p.courses, sessions: p.sessions,
    events: p.school.events, extras: p.school.extras, marks: p.school.marks, rules: [...p.school.rules.values()], scale: p.scale, now: p.now,
  };

  const send = (question: string) => {
    if (!question.trim()) return;
    conversation = [...talk, { question: question.trim(), answer: ask(question, data, language) }].slice(-30);
    setTalk(conversation);
    setText('');
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send(text);
  };

  const openSource = (s: Source) => {
    if (s.kind === 'item') p.onOpenItem(s.id);
    else if (s.kind === 'class') p.onOpenCourse(s.courseId, 'topics');
    else if (s.kind === 'course') p.onOpenCourse(s.courseId, s.tab);
    else if (s.kind === 'event') p.onOpenCalendar();
    else if (s.kind === 'file') {
      const file = loaded.files.find((f) => f.id === s.id);
      if (file) setPreview({ file: courseFilePreview(file) });
    } else {
      const quote = loaded.starred.find((q) => q.id === s.id);
      if (quote) setPreview({ file: starredPreview(quote), annotationId: quote.id });
    }
  };

  const last = talk[talk.length - 1];
  const suggestions = (last?.answer.suggestions.length ? last.answer.suggestions : suggestedQuestions(data, last ? languageOf(last.question, language) : language)).slice(0, p.compact ? 3 : 5);

  return (
    <div className={`mx-auto flex h-full max-w-2xl flex-col ${p.compact ? 'px-4' : 'px-8 max-md:px-4'}`}>
      <div className="flex-1 overflow-y-auto pb-4">
        <header className="flex flex-col items-center pb-6 text-center">
          <Sloth pose="hang" size={talk.length ? 90 : p.compact ? 120 : 150} />
          <h1 className={`mt-2 ${p.compact ? 'text-lg' : 'text-2xl'} font-semibold tracking-tight text-ink ${slothHidden() ? 'pt-6' : ''}`}>{t('Ask')}</h1>
          <p className="mt-0.5 max-w-md text-sm text-muted">{t('Answers come only from what’s in your app. Tap one to see where it’s from.')}</p>
        </header>

        <div className="space-y-5" aria-live="polite">
          {talk.map(({ question, answer }, i) => (
            <div key={i}>
              <div className="flex justify-end"><p className="max-w-[80%] rounded-2xl rounded-br-md bg-accent-soft px-4 py-2 text-[15px] text-ink">{question}</p></div>
              <div className="mt-3 max-w-[92%]">
                <p className="whitespace-pre-line text-[15px] leading-relaxed text-ink">{answer.text}</p>
                {answer.sources.length > 0 && <Sources sources={answer.sources} onOpen={openSource} />}
                {!answer.understood && (
                  <button type="button" onClick={p.onSearch} className="mt-2 text-sm text-accent hover:underline">{t('Search for it instead')}</button>
                )}
              </div>
            </div>
          ))}
        </div>
        <div ref={end} />
      </div>

      <div className={`shrink-0 border-t border-line bg-canvas pt-3 ${p.compact ? 'pb-4' : 'pb-5 max-md:pb-3'}`}>
        <div className="mb-3 flex gap-2 max-md:-mx-4 max-md:overflow-x-auto max-md:px-4 md:flex-wrap">
          {suggestions.map((s) => (
            <button key={s} type="button" onClick={() => send(s)}
              className="shrink-0 rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-ink hover:border-accent/60 pointer-coarse:py-2">{s}</button>
          ))}
        </div>
        <form onSubmit={submit} className="flex items-center gap-2 rounded-2xl border border-line bg-surface py-1.5 pr-1.5 pl-4 focus-within:border-accent">
          <input autoFocus={!isMobile} value={text} onChange={(e) => setText(e.target.value)} enterKeyHint="send" placeholder={t('Ask about your week, exams, attendance…')}
            className="min-w-0 flex-1 bg-transparent py-1.5 text-[15px] text-ink outline-none placeholder:text-muted/70" />
          <button type="submit" disabled={!text.trim()} title={t('Ask')} className="rounded-xl bg-accent p-2.5 text-surface disabled:opacity-40"><SendHorizontal size={16} /></button>
        </form>
      </div>

      {preview && <Preview files={[preview.file]} index={0} onIndexChange={() => {}} initialAnnotationId={preview.annotationId} onClose={() => setPreview(null)} />}
    </div>
  );
}

function Sources({ sources, onOpen }: { sources: Source[]; onOpen: (s: Source) => void }) {
  const [all, setAll] = useState(false);
  const icon = (s: Source) =>
    s.kind === 'file' ? <FileIcon name={s.label} size={14} tinted />
    : s.kind === 'star' ? <Star size={14} />
    : s.kind === 'item' ? <ListTodo size={14} />
    : s.kind === 'event' ? <CalendarDays size={14} /> : <BookOpen size={14} />;
  return (
    <div className="mt-2.5 overflow-hidden rounded-xl border border-line bg-surface">
      {(all ? sources : sources.slice(0, SOURCES_SHOWN)).map((s, i) => (
        <button key={i} type="button" onClick={() => onOpen(s)} className="flex w-full items-center gap-2.5 border-b border-line px-3 py-2 text-left last:border-b-0 hover:bg-surface-2">
          <span className="shrink-0 text-muted">{icon(s)}</span>
          <span className={`min-w-0 flex-1 text-sm text-ink ${s.kind === 'star' ? 'line-clamp-2 font-serif italic' : 'truncate'}`}>{s.label}</span>
          <span className="max-w-[45%] shrink-0 truncate text-xs text-muted">{s.detail}</span>
        </button>
      ))}
      {!all && sources.length > SOURCES_SHOWN && (
        <button type="button" onClick={() => setAll(true)} className="w-full px-3 py-2 text-left text-xs text-muted hover:text-ink">{t('Show {n} more', { n: sources.length - SOURCES_SHOWN })}</button>
      )}
    </div>
  );
}
