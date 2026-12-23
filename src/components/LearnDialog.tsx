import { useEffect, useRef, useState } from 'react';
import { ExternalLink, LoaderCircle } from 'lucide-react';
import type { AcademicEvent, Course, Settings } from '../lib/types';
import { errorText } from '../lib/errors';
import { indexNewFiles } from '../lib/fileText';
import { t, tn } from '../lib/i18n';
import { fetchFiles, learn, namesInCourses, readLearn, sameName, type LearnCourse } from '../lib/learn';
import { showNotice } from '../lib/notice';
import { squash } from '../lib/textMatch';
import { FileIcon } from './FileIcon';
import { Button, Modal, inputBase } from './ui';

interface Props {
  courses: Course[];
  events: AcademicEvent[];
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  onChanged: () => void;
  onError: (message: string) => void;
  onClose: () => void;
}

type Step = { at: 'start' } | { at: 'login' } | { at: 'reading'; course: string } | { at: 'list'; courses: LearnCourse[] } | { at: 'fetching'; n: number; total: number; name: string };

const SKIP = 'skip';
const NEW = 'new';

/** New slides and handouts from IEU Learn. The user signs in there; Strainless doesn't see the password. */
export function LearnDialog({ courses, events, settings, onChange, onChanged, onError, onClose }: Props) {
  const [step, setStep] = useState<Step>({ at: 'start' });
  const [error, setError] = useState<string | null>(null);
  const [into, setInto] = useState<Record<string, string>>({}); // Learn course → course id, new or skip
  const [off, setOff] = useState<Set<string>>(new Set()); // files that aren't ticked
  const [old, setOld] = useState<Set<string>>(new Set()); // files seen before or in the app already
  const [showOld, setShowOld] = useState(false);
  const gone = useRef(false);
  const busy = useRef(false);
  const signOut = () => void learn.close().catch(() => {});

  // Leaving signs out and closes Learn's window, whichever way the dialog goes away. Work under
  // way ends first, since it may have to switch back to the other student number.
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; if (!busy.current) signOut(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const read = async () => {
    busy.current = true;
    setStep({ at: 'reading', course: '' });
    try {
      await learn.hide();
      const found = await readLearn((course) => { if (!gone.current) setStep({ at: 'reading', course }); });
      const names = await namesInCourses(courses);
      const seen = new Set(settings.learnSeen ?? []);
      const known = new Set<string>();
      const targets: Record<string, string> = {};
      for (const c of found) {
        const mine = courses.find((x) => squash(x.name) === squash(c.code));
        targets[c.id] = mine ? String(mine.id) : c.files.length ? NEW : SKIP;
        for (const f of c.files) if (seen.has(f.key) || (mine && names.get(mine.id)?.has(sameName(f.name)))) known.add(f.key);
      }
      if (gone.current) return;
      setInto(targets);
      setOld(known);
      setOff(new Set(known));
      setStep({ at: 'list', courses: found });
    } catch (e) {
      if (gone.current) return;
      setError(errorText(e));
      setStep({ at: 'start' });
    } finally {
      busy.current = false;
      if (gone.current) signOut();
    }
  };

  const signIn = async () => {
    setError(null);
    try {
      await learn.open('IEU Learn');
      setStep({ at: 'login' });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const waiting = step.at === 'login';
  useEffect(() => {
    if (!waiting) return;
    let asking = false;
    const timer = window.setInterval(() => {
      if (asking) return;
      asking = true;
      void learn.state().then((s) => {
        if (gone.current) return;
        if (s.signed_in) void read();
        else if (!s.open) setStep({ at: 'start' });
      }).finally(() => { asking = false; });
    }, 800);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  const list = step.at === 'list' ? step.courses : [];
  const wanted = list.flatMap((course) => {
    const files = into[course.id] === SKIP ? [] : course.files.filter((f) => !off.has(f.key));
    return files.length ? [{ course, files, into: courses.find((c) => String(c.id) === into[course.id]) ?? null }] : [];
  });
  const total = wanted.reduce((n, w) => n + w.files.length, 0);

  const fetchAll = async () => {
    // What was left out isn't offered as new next time.
    const passed = list.flatMap((c) => c.files).filter((f) => !wanted.some((w) => w.files.includes(f))).map((f) => f.key);
    busy.current = true;
    setStep({ at: 'fetching', n: 0, total, name: '' });
    try {
      const r = await fetchFiles(wanted, list[0]?.number ?? null, events, (n, name) => { if (!gone.current) setStep({ at: 'fetching', n, total, name }); }, () => gone.current);
      const before = settings.learnSeen;
      onChange({ learnSeen: [...new Set([...(before ?? []), ...passed, ...r.done])] });
      onChanged();
      indexNewFiles();
      if (r.failed.length) onError(`${tn(r.failed.length, '1 file didn’t come through:', '{n} files didn’t come through:')} ${r.failed.slice(0, 3).map((f) => `${f.name} (${errorText(f.error)})`).join(', ')}`);
      showNotice(r.added ? tn(r.added, '1 new file from Learn.', '{n} new files from Learn.') : t('Nothing new was added.'), {
        actions: r.added ? [{ label: t('Undo'), run: () => void r.undo().then(() => { onChange({ learnSeen: before ?? [] }); showNotice(t('Undone.')); }, (e) => onError(errorText(e))).finally(onChanged) }] : [],
      });
    } catch (e) {
      onError(errorText(e));
    }
    busy.current = false;
    if (gone.current) signOut();
    else onClose();
  };

  const toggle = (keys: string[], on: boolean) => setOff((all) => { const next = new Set(all); for (const k of keys) if (on) next.delete(k); else next.add(k); return next; });
  const fresh = list.reduce((n, c) => n + c.files.filter((f) => !old.has(f.key)).length, 0);

  return (
    <Modal title={t('Files from IEU Learn')} onClose={onClose} width="w-[640px]"
      footer={(
        <div className="flex items-center justify-end gap-3">
          {step.at === 'list' && old.size > 0 && (
            <label className="mr-auto flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} className="accent-[var(--accent)]" /> {t('Also show the ones I have')}</label>
          )}
          <Button onClick={onClose}>{step.at === 'fetching' ? t('Stop') : t('Cancel')}</Button>
          {(step.at === 'start' || step.at === 'login') && <Button variant="primary" onClick={() => void signIn()}><ExternalLink size={14} /> {step.at === 'login' ? t('Show the Learn window') : t('Sign in on Learn')}</Button>}
          {step.at === 'list' && <Button variant="primary" disabled={!total} onClick={() => void fetchAll()}>{tn(total, 'Get 1 file', 'Get {n} files')}</Button>}
        </div>
      )}>
      <div className="p-5">
        {error && <p className="mb-3 text-sm text-danger">{error}</p>}
        {step.at === 'start' && (
          <div className="space-y-2 text-sm text-muted">
            <p className="text-ink">{t('Finds new slides and handouts on learn.ieu.edu.tr and puts each into its course and week.')}</p>
            <p>{t('Learn opens in its own window and you sign in there. Strainless doesn’t see or keep your password, and signs out when you’re done.')}</p>
          </div>
        )}
        {step.at === 'login' && <p className="text-sm text-ink">{t('Sign in in the Learn window. It goes on by itself after that.')}</p>}
        {(step.at === 'reading' || step.at === 'fetching') && (
          <p className="flex items-center gap-2.5 py-4 text-sm text-muted">
            <LoaderCircle size={16} className="shrink-0 animate-spin" />
            <span className="min-w-0 truncate">{step.at === 'reading' ? `${t('Looking through your courses…')} ${step.course}` : `${step.n} / ${step.total} · ${step.name}`}</span>
          </p>
        )}
        {step.at === 'list' && (
          <div className="space-y-4">
            <p className="text-sm text-muted">{fresh ? tn(fresh, '1 file is new.', '{n} files are new.') : t('Nothing new on Learn. You have everything.')}</p>
            {list.map((c) => {
              const files = c.files.filter((f) => showOld || !old.has(f.key));
              if (!files.length) return null;
              const skipped = into[c.id] === SKIP;
              const all = files.every((f) => !off.has(f.key));
              return (
                <section key={c.id} className="rounded-xl border border-line bg-surface">
                  <div className="flex flex-wrap items-center gap-2.5 border-b border-line px-3 py-2">
                    <input type="checkbox" aria-label={c.code} disabled={skipped} checked={!skipped && all} onChange={(e) => toggle(files.map((f) => f.key), e.target.checked)} className="accent-[var(--accent)]" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{c.code} <span className="font-normal text-muted">{c.title}</span></span>
                    <select aria-label={t('Course')} value={into[c.id]} onChange={(e) => setInto((x) => ({ ...x, [c.id]: e.target.value }))} className={`${inputBase} max-w-44`}>
                      {courses.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      <option value={NEW}>{t('New course: {name}', { name: c.code })}</option>
                      <option value={SKIP}>{t('Leave out')}</option>
                    </select>
                  </div>
                  {!skipped && (
                    <ul className="px-3 py-1.5">
                      {files.map((f) => (
                        <li key={f.key}>
                          <label className="flex items-center gap-2.5 py-1 text-sm text-ink">
                            <input type="checkbox" checked={!off.has(f.key)} onChange={(e) => toggle([f.key], e.target.checked)} className="accent-[var(--accent)]" />
                            <FileIcon name={f.name} size={14} tinted className="shrink-0" />
                            <span className="min-w-0 flex-1 truncate" title={f.name}>{f.name}</span>
                            <span className="max-w-40 shrink-0 truncate text-xs text-muted" title={f.unit}>{old.has(f.key) ? t('Seen before') : f.unit}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                  {c.viewOnly > 0 && <p className="px-3 pb-2 text-xs text-muted">{tn(c.viewOnly, '1 presentation can only be viewed on Learn.', '{n} presentations can only be viewed on Learn.')}</p>}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
