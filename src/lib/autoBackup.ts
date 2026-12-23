// Weekly automatic backup into a folder the user picked (OneDrive, Google Drive,
// a USB stick…). Uses the same zip as "Back up now", and keeps only the newest few.

import { invoke } from '@tauri-apps/api/core';
import { appCacheDir, join } from '@tauri-apps/api/path';
import { open } from '@tauri-apps/plugin-dialog';
import type { BackupManifest, Settings } from './types';
import { backupName, exportBackup } from './db';
import { dayDiff, toDateInput } from './dates';
import { t } from './i18n';
import { isAndroid } from './platform';

export const AUTO_BACKUP_EVERY_DAYS = 7;
export const AUTO_BACKUPS_KEPT = 4;

/** Asks for the folder; null when the user changes their mind. */
export async function pickBackupFolder(title: string): Promise<string | null> {
  if (isAndroid) return invoke<string | null>('pick_backup_folder');
  const dir = await open({ title, directory: true, multiple: false });
  return typeof dir === 'string' ? dir : null;
}

/** "Download/Strainless" out of Android's content://…/tree/primary%3ADownload%2FStrainless. */
export function folderLabel(dir: string): string {
  if (!dir.startsWith('content://')) return dir;
  const id = decodeURIComponent(dir.split('/tree/')[1] ?? '');
  // Cloud folders have ids instead of names.
  return dir.includes('externalstorage') ? id.split(':').slice(1).join(':') || t('Internal storage') : t('A folder in another app');
}

/** True when automatic backup is on and the last backup (made any way) is a week old. */
export function autoBackupDue(settings: Settings, now: Date): boolean {
  if (!settings.autoBackupDir) return false;
  return !settings.lastBackupAt || dayDiff(new Date(settings.lastBackupAt), now) >= AUTO_BACKUP_EVERY_DAYS;
}

/** Writes Strainless-auto-<date> into the folder, then removes all but the newest few. */
export async function runAutoBackup(dir: string): Promise<BackupManifest> {
  const name = await backupName('Strainless-auto', toDateInput(new Date()));
  if (isAndroid) {
    // The folder belongs to another app, so the backup is finished here first and then handed over.
    const path = await join(await appCacheDir(), name);
    const manifest = await exportBackup(path);
    await invoke('save_backup', { path, folder: dir, keep: AUTO_BACKUPS_KEPT });
    return manifest;
  }
  const manifest = await exportBackup(await join(dir, name));
  await invoke('prune_auto_backups', { dir, keep: AUTO_BACKUPS_KEPT });
  return manifest;
}
