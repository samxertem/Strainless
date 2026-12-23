import { useEffect, useState, type ReactNode } from 'react';
import { ask, open, save } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { sendNotification } from '@tauri-apps/plugin-notification';
import { Archive, BellRing, CalendarDays, CloudDownload, FolderOpen, MonitorSmartphone, RotateCcw } from 'lucide-react';
import type { Category, Course, CourseSession, Item, SchoolData, Settings } from '../lib/types';
import type { ThemePref } from '../lib/hooks';
import * as db from '../lib/db';
import { buildIcs } from '../lib/ics';
import { AUTO_BACKUPS_KEPT, folderLabel, pickBackupFolder } from '../lib/autoBackup';
import { toDateInput } from '../lib/dates';
import { isAndroid, isIOS, isMobile } from '../lib/platform';
import { askExactAlarms, ensureNotificationPermission, useExactAlarms } from '../lib/reminders';
import { language, setLanguage, t, locale } from '../lib/i18n';
import { Button, FieldLabel, inputClass, Modal, Segmented } from './ui';
import { errorText } from '../lib/errors';

interface Props {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  themePref: ThemePref;
  onThemeChange: (pref: ThemePref) => void;
  items: Item[];
  categoriesById: Map<number, Category>;
  courses: Course[];
  sessions: CourseSession[];
  school: SchoolData;
  onSync: () => void;
  onLearn: () => void;
  onClose: () => void;
}

type Status = { kind: 'ok' | 'error'; text: string; path?: string } | null;

// Android only knows endings it has a type for, and would hide protected backups.
const openFilters = isAndroid ? undefined : [{ name: t('Strainless backup'), extensions: ['zip', 'strainless'] }];
const fullDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function SettingsDialog({
  settings, onChange, themePref, onThemeChange, items, categoriesById, courses, sessions, school, onSync, onLearn, onClose,
}: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>(null);
  const [isProtected, setProtected] = useState<boolean | null>(null);
  /** Which password is being asked for: a new one, or the one of a backup that is being restored. */
  const [asking, setAsking] = useState<{ kind: 'new' } | { kind: 'restore'; path: string; wrong: boolean } | null>(null);
  useEffect(() => { db.backupHasPassword().then(setProtected, () => setProtected(false)); }, []);
  const exact = useExactAlarms();

  const attempt = async (label: string, op: () => Promise<void>) => {
    setBusy(label);
    setStatus(null);
    try {
      await op();
    } catch (e) {
      setStatus({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const exportBackup = () =>
    attempt('backup', async () => {
      const now = new Date();
      // With the time, so a second one the same day doesn't end in “(1)” after the file type.
      const defaultPath = await db.backupName('Strainless-backup', `${toDateInput(now)}-${now.toTimeString().slice(0, 5).replace(':', '')}`);
      const dest = await save({ title: t('Save backup'), defaultPath, filters: isAndroid ? undefined : [{ name: t('Strainless backup'), extensions: [defaultPath.split('.').pop()!] }] });
      if (!dest) return;
      const manifest = await db.exportBackup(dest);
      onChange({ lastBackupAt: manifest.created_at });
      setStatus({ kind: 'ok', text: t('Backed up {item_count} items and {attachment_count} files.', { item_count: manifest.item_count, attachment_count: manifest.attachment_count }), path: dest });
    });

  const pickBackup = () =>
    attempt('restore', async () => {
      const path = await open({ title: t('Choose a Strainless backup'), filters: openFilters, multiple: false });
      if (path && !Array.isArray(path)) await restoreFrom(path, null);
    });

  const restoreFrom = async (path: string, password: string | null) => {
    let manifest;
    try {
      manifest = await db.inspectBackup(path, password);
    } catch (e) {
      if (e !== 'needs-password' && e !== 'wrong-password') throw e;
      setAsking({ kind: 'restore', path, wrong: e === 'wrong-password' });
      return;
    }
    setAsking(null);
    const ok = await ask(
      [
        t('Restore the backup from {day}?', { day: fullDate.format(new Date(manifest.created_at)) }),
        t('It has {items} items and {files} attachments, and replaces everything currently in Strainless.', { items: manifest.item_count, files: manifest.attachment_count }),
        isMobile ? t('Your current data is not deleted: the app keeps a copy.') : t('Your current data is not deleted: it is moved to a “pre-restore” folder inside the data folder.'),
      ].join('\n\n'),
      { title: t('Restore backup'), kind: 'warning', okLabel: t('Restore'), cancelLabel: t('Cancel') },
    );
    if (!ok) return;
    await db.restoreBackup(path, password);
    window.location.reload();
  };

  const setPassword = (password: string | null) =>
    attempt('password', async () => {
      await db.setBackupPassword(password);
      setProtected(password !== null);
      setAsking(null);
    });

  const exportCalendar = () =>
    attempt('calendar', async () => {
      const dest = await save({ title: t('Export deadlines'), defaultPath: 'Strainless-deadlines.ics', filters: [{ name: t('Calendar'), extensions: ['ics'] }] });
      if (!dest) return;
      const open = items.filter((i) => i.status !== 'done' && i.due_at).length;
      await db.writeCalendarFile(dest, buildIcs(items, categoriesById, new Date(), { courses, sessions, ...school }));
      const classes = sessions.length ? t(' and {n} weekly classes', { n: sessions.length }) : '';
      setStatus({ kind: 'ok', text: t('Exported {open} deadlines{classes}. Import the file into Google Calendar, Apple Calendar or Outlook.', { open, classes }), path: dest });
    });

  const testNotification = () =>
    attempt('test', async () => {
      if (!(await ensureNotificationPermission())) throw new Error(t('Notifications are blocked for Strainless in your system settings.'));
      const body = t('Reminders are working. You will be nudged before deadlines.');
      sendNotification({ title: 'Strainless', body, largeBody: body, icon: isAndroid ? 'ic_stat_strainless' : undefined });
    });

  const lastBackup = settings.lastBackupAt ? fullDate.format(new Date(settings.lastBackupAt)) : t('Never');

  const pickAutoBackupFolder = () =>
    attempt('folder', async () => {
      const dir = await pickBackupFolder(t('Choose a folder for weekly backups'));
      if (dir) onChange({ autoBackupDir: dir });
    });

  return (
    <Modal title={t('Settings')} onClose={onClose} width="w-[600px]">
      <div className="divide-y divide-line">
        <Group title={t('Appearance')}>
          <Segmented value={themePref} onChange={onThemeChange}
            options={[{ value: 'system', label: t('Match system') }, { value: 'light', label: t('Light') }, { value: 'dark', label: t('Dark') }]} />
          <div className="mt-4">
            <Toggle checked={settings.showSloth} onChange={(v) => onChange({ showSloth: v })} label={t('Show the sloth')} detail={t('A quiet companion on empty pages.')} />
          </div>
        </Group>

        <Group title={language === 'tr' ? t('Dil · Language') : t('Language · Dil')}>
          <Segmented value={language} onChange={setLanguage} options={[{ value: 'en', label: 'English' }, { value: 'tr', label: 'Türkçe' }]} />
        </Group>

        <Group title={t('Reminders')} hint={isMobile ? t('Notifications on this phone, also when Strainless is closed.')
          : t('Desktop notifications while Strainless is open. Missed ones catch up when you open the app.')}>
          <Toggle checked={settings.remindersEnabled} onChange={(v) => onChange({ remindersEnabled: v })} label={t('Remind me about deadlines')} />
          <div className={`mt-2 ml-7 space-y-1.5 ${settings.remindersEnabled ? '' : 'pointer-events-none opacity-40'}`}>
            <Toggle small checked={settings.remindDayBefore} onChange={(v) => onChange({ remindDayBefore: v })}
              label={t('A day before')} detail={t('24 h before timed deadlines · 09:00 the day before all-day ones')} />
            <Toggle small checked={settings.remindSameDay} onChange={(v) => onChange({ remindSameDay: v })}
              label={t('Shortly before')} detail={t('1 h before timed deadlines · 09:00 on the day for all-day ones')} />
            <Toggle small checked={settings.remindClasses} onChange={(v) => onChange({ remindClasses: v })}
              label={t('After a class: were you there?')} detail={t('Only for courses where you count attendance.')} />
            <Toggle small checked={settings.remindAcademic} onChange={(v) => onChange({ remindAcademic: v })}
              label={t('Exam weeks, add/drop and withdrawal')} detail={t('From your academic calendar.')} />
          </div>
          {exact === false && settings.remindersEnabled && (
            <div className="mt-3 rounded-lg bg-surface-2 px-3 py-2.5 text-xs text-muted">
              {t('To save battery, Android may deliver reminders up to an hour late, so the ones shortly before a deadline are sent an hour earlier.')}
              <button type="button" onClick={() => void attempt('exact', askExactAlarms)} className="mt-1.5 block font-medium text-accent">{t('Allow reminders on the minute')}</button>
            </div>
          )}
          <div className="mt-3">
            <Button onClick={testNotification} disabled={busy !== null}><BellRing size={14} /> {t('Send a test notification')}</Button>
          </div>
        </Group>

        <Group title={t('Backup')} hint={t('Last backup: {lastBackup}. One zip with every item, note and attachment.', { lastBackup })}>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={exportBackup} disabled={busy !== null}>
              <Archive size={14} /> {busy === 'backup' ? t('Backing up…') : t('Back up now…')}
            </Button>
            <Button onClick={pickBackup} disabled={busy !== null}>
              <RotateCcw size={14} /> {busy === 'restore' ? t('Restoring…') : t('Restore from backup…')}
            </Button>
          </div>
          {asking?.kind === 'restore' && (
            <PasswordForm key={String(asking.wrong)} label={t('This backup has a password')} action={t('Open it')} problem={asking.wrong ? t('That password doesn’t open it. Try again.') : null}
              busy={busy !== null} onCancel={() => setAsking(null)} onSubmit={(p) => void attempt('restore', () => restoreFrom(asking.path, p))} />
          )}
          <div className="mt-4">
            <Toggle checked={isProtected === true || asking?.kind === 'new'} onChange={(on) => (on ? setAsking({ kind: 'new' }) : isProtected ? void setPassword(null) : setAsking(null))}
              label={t('Protect backups with a password')} detail={t('For backups in a shared or cloud folder. Your journal stays yours.')} />
          </div>
          {asking?.kind === 'new' && (
            <PasswordForm isNew label={t('New password')} action={t('Protect')} problem={null} busy={busy !== null} onCancel={() => setAsking(null)} onSubmit={(p) => void setPassword(p)} />
          )}
          {!isIOS && <div className="mt-4">
            <Toggle checked={settings.autoBackupDir !== null}
              onChange={(on) => (on ? pickAutoBackupFolder() : onChange({ autoBackupDir: null }))}
              label={t('Back up automatically every week')}
              detail={isAndroid ? t('Keeps the {n} newest. They stay there even if the phone app is removed.', { n: AUTO_BACKUPS_KEPT }) : t('Keeps the {n} newest. A folder inside OneDrive or Google Drive keeps a copy off this computer too.', { n: AUTO_BACKUPS_KEPT })} />
            {settings.autoBackupDir && (
              <div className="mt-2 ml-12 flex items-center gap-2 text-xs">
                <FolderOpen size={13} className="shrink-0 text-muted" />
                <span className="min-w-0 truncate text-ink" title={folderLabel(settings.autoBackupDir)}>{folderLabel(settings.autoBackupDir)}</span>
                <button type="button" onClick={pickAutoBackupFolder} className="shrink-0 font-medium text-accent hover:underline">{t('Change…')}</button>
              </div>
            )}
          </div>}
        </Group>

        <Group title={t('Phone and computer')} hint={t('The same Strainless on both, over your own Wi-Fi. No account, no cloud.')}>
          <Button onClick={onSync}><MonitorSmartphone size={14} /> {t('Connect or sync…')}</Button>
        </Group>

        {!isMobile && <Group title="IEU Learn" hint={t('For students of İzmir University of Economics: new slides and handouts, straight into the right course.')}>
          <Button onClick={onLearn}><CloudDownload size={14} /> {t('Get new files…')}</Button>
        </Group>}

        <Group title={t('Calendar')} hint={t('Puts your open deadlines and your weekly timetable into your calendar app. Re-export any time; re-importing updates events instead of duplicating them.')}>
          <Button onClick={exportCalendar} disabled={busy !== null}><CalendarDays size={14} /> {t('Export deadlines & classes (.ics)…')}</Button>
        </Group>

        {isMobile ? (
          <Group title={t('Data')} hint={t('Everything lives on this phone. No account, no cloud. Deleting the app deletes it too, so make a backup now and then.')}>{null}</Group>
        ) : (
          <Group title={t('Data')} hint={t('Everything lives on this computer: a SQLite database plus an attachments folder. No account, no cloud.')}>
            <Button onClick={() => void attempt('folder', db.openDataFolder)}><FolderOpen size={14} /> {t('Open data folder')}</Button>
          </Group>
        )}

        {!isMobile && <Group title={t('Keyboard')}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
            {[
              ['Ctrl/⌘ N', t('Add an item')],
              ['Ctrl/⌘ K', t('Search everything')],
              ['Ctrl/⌘ ,', t('Settings')],
              ['Esc', t('Close the open panel')],
              ['← →', t('Previous / next file in preview')],
              ['Ctrl/⌘ Z', t('Undo the last pen line (while the pen is out)')],
            ].map(([key, what]) => (
              <div key={key} className="contents">
                <dt><kbd className="rounded border border-line bg-surface px-1.5 py-0.5 text-xs text-ink">{key}</kbd></dt>
                <dd className="text-muted">{what}</dd>
              </div>
            ))}
          </dl>
        </Group>}
      </div>

      {status && (
        <div className={`mx-5 mb-5 flex items-start gap-3 rounded-lg px-3 py-2.5 text-sm ${
          status.kind === 'ok' ? 'bg-accent-soft text-ink' : 'bg-danger-soft text-ink'}`}>
          <span className="flex-1 break-words">{status.text}</span>
          {status.path && !isMobile && (
            <button type="button" onClick={() => void revealItemInDir(status.path!)}
              className="shrink-0 text-xs font-medium text-accent hover:underline">{t('Show file')}</button>
          )}
        </div>
      )}
    </Modal>
  );
}

function PasswordForm({ label, action, problem, isNew, busy, onSubmit, onCancel }: {
  label: string; action: string; problem: string | null; isNew?: boolean; busy: boolean; onSubmit: (password: string) => void; onCancel: () => void;
}) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const differs = isNew && again !== '' && !password.startsWith(again);
  const ready = password !== '' && (!isNew || (password.length >= 6 && password === again));
  return (
    <form className="mt-3 space-y-3 rounded-xl bg-surface-2 p-4" onSubmit={(e) => { e.preventDefault(); if (ready && !busy) onSubmit(password); }}>
      <label className="block"><FieldLabel>{label}</FieldLabel>
        <input type="password" autoFocus autoComplete={isNew ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
      </label>
      {isNew && (
        <label className="block"><FieldLabel>{t('Once more')}</FieldLabel>
          <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={inputClass} />
        </label>
      )}
      <p className="text-xs text-muted">
        {problem ?? (differs ? t('The two don’t match yet.') : isNew ? t('At least 6 characters. Keep it somewhere safe: without it nobody can open the backup, not even Strainless.') : t('The one that was set when this backup was made.'))}
      </p>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!ready || busy}>{action}</Button>
        <Button onClick={onCancel}>{t('Cancel')}</Button>
      </div>
    </form>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="px-5 py-4">
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {hint && <p className="mt-0.5 mb-3 text-xs text-muted">{hint}</p>}
      <div className={hint ? '' : 'mt-3'}>{children}</div>
    </section>
  );
}

function Toggle({ checked, onChange, label, detail, small }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; detail?: string; small?: boolean;
}) {
  return (
    <label className="flex cursor-default items-start gap-3">
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
        className={`relative mt-0.5 shrink-0 rounded-full transition-colors ${small ? 'h-4 w-7' : 'h-5 w-9'} ${checked ? 'bg-accent' : 'bg-line'}`}>
        <span className={`absolute top-0.5 left-0.5 rounded-full bg-surface shadow transition-transform ${
          small ? 'size-3' : 'size-4'} ${checked ? (small ? 'translate-x-3' : 'translate-x-4') : ''}`} />
      </button>
      <span>
        <span className={`block text-ink ${small ? 'text-[13px]' : 'text-sm'}`}>{label}</span>
        {detail && <span className="block text-xs text-muted">{detail}</span>}
      </span>
    </label>
  );
}
