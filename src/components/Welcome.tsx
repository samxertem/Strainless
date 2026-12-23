import type { ReactNode } from 'react';
import { BookOpen, CalendarDays, FileText, MonitorSmartphone } from 'lucide-react';
import { language, setLanguage, t } from '../lib/i18n';
import { Segmented } from './ui';
import { Sloth } from './Sloth';

interface Props {
  onAddCourse: () => void;
  onSyllabus: () => void;
  onCalendar: () => void;
  onSync: () => void;
  onRestore: () => void;
  onSkip: () => void;
}

/** The first thing a new user sees. Every step is optional and can be found again later. */
export function Welcome({ onAddCourse, onSyllabus, onCalendar, onSync, onRestore, onSkip }: Props) {
  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center px-6 py-10 text-center">
      <Segmented value={language} onChange={setLanguage} options={[{ value: 'en', label: 'English' }, { value: 'tr', label: 'Türkçe' }]} />
      <Sloth pose="wave" size={190} className="mt-6" />
      <h1 className="mt-3 font-serif text-3xl text-ink">{t('Welcome. Let’s take it slowly.')}</h1>
      <p className="mt-2 text-sm text-muted">{t('Strainless keeps your courses, deadlines and files in one calm place. Start with whichever is easiest.')}</p>
      <div className="mt-7 w-full space-y-2.5 text-left">
        <Step icon={<FileText size={18} />} title={t('Read a syllabus')} text={t('Topics, grading and exam dates come in by themselves.')} onClick={onSyllabus} main />
        <Step icon={<BookOpen size={18} />} title={t('Add your first course')} text={t('Its name and class times are enough.')} onClick={onAddCourse} />
        <Step icon={<CalendarDays size={18} />} title={t('Add the academic calendar')} text={t('Holidays, exam weeks and deadlines of your university.')} onClick={onCalendar} />
        <Step icon={<MonitorSmartphone size={18} />} title={t('I already use Strainless')} text={t('Connect your phone and computer, and everything comes over.')} onClick={onSync} />
      </div>
      <div className="mt-6 flex gap-6 text-sm text-muted">
        <button type="button" onClick={onRestore} className="hover:text-ink">{t('Restore a backup')}</button>
        <button type="button" onClick={onSkip} className="hover:text-ink">{t('Just look around')}</button>
      </div>
    </div>
  );
}

function Step({ icon, title, text, onClick, main }: { icon: ReactNode; title: string; text: string; onClick: () => void; main?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={`flex w-full items-center gap-4 rounded-2xl border px-4 py-3.5 text-left transition-colors hover:border-accent/60 ${main ? 'border-accent/40 bg-accent-soft' : 'border-line bg-surface'}`}>
      <span className="text-accent">{icon}</span>
      <span>
        <span className="block text-[15px] font-medium text-ink">{title}</span>
        <span className="block text-xs text-muted">{text}</span>
      </span>
    </button>
  );
}
