import { open, save } from '@tauri-apps/plugin-dialog';
import type { FolderPlace } from '../../lib/types';
import { describeImport, importPaths } from '../../lib/folders';
import { dismissNotice, showNotice } from '../../lib/notice';
import { exportAsFolder, exportAsZip, type ExportEntry } from '../../lib/exporting';
import { isMobile } from '../../lib/platform';
import { indexNewFiles } from '../../lib/fileText';
import { t, tn } from '../../lib/i18n';

/** Opens the system picker for files or folders. Returns [] when cancelled. */
export async function pickPaths(what: 'files' | 'folder', title: string): Promise<string[]> {
  const picked = await open({ multiple: true, directory: what === 'folder', title });
  return !picked ? [] : Array.isArray(picked) ? picked : [picked];
}

/** Copies files and folders in, showing progress and then what happened in the notice line. */
export async function importWithNotice(
  place: FolderPlace,
  paths: string[],
  opts: { folderId?: number | null; topicId?: number | null } = {},
): Promise<void> {
  if (paths.length === 0) return;
  showNotice(t('Copying…'), { busy: true });
  try {
    const result = await importPaths(place, paths, {
      ...opts,
      onProgress: (done, total) => total > 3 && showNotice(t('Copying {n} of {total}…', { n: done + 1, total }), { busy: true }),
    });
    showNotice(describeImport(result));
    if (result.added > 0) indexNewFiles(); // make new PDFs and slides searchable
  } catch (e) {
    dismissNotice();
    throw e;
  }
}

/**
 * Builds the export, asks where to put it, writes it and opens the new folder.
 * Phones can't write folders, so there it's one zip instead.
 * `build` runs first, so an empty course says so before any dialog appears.
 */
export async function exportWithNotice(name: string, build: () => Promise<ExportEntry[]>): Promise<void> {
  const entries = await build();
  if (entries.length === 0) {
    showNotice(t('“{name}” has no files or notes to export yet.', { name }));
    return;
  }
  if (isMobile) {
    const zip = await save({ defaultPath: `${name.replace(/[\\/:*?"<>|]/g, '_')}.zip`, filters: [{ name: 'Zip', extensions: ['zip'] }] });
    if (!zip) return;
    await writeWithNotice(entries.length, async () => {
      await exportAsZip(zip, name, entries);
      return t('Exported “{name}” as a zip', { name });
    });
    return;
  }
  const dest = await open({ directory: true, title: t('Export “{name}” to…', { name }) });
  if (!dest || Array.isArray(dest)) return;
  await writeWithNotice(entries.length, async () => t('Exported to {n}', { n: await exportAsFolder(dest, name, entries) }));
}

/** Runs an export with a busy notice, then shows the message it returns. */
async function writeWithNotice(count: number, write: () => Promise<string>): Promise<void> {
  showNotice(tn(count, 'Exporting 1 file…', 'Exporting {n} files…'), { busy: true });
  try {
    showNotice(await write());
  } catch (e) {
    dismissNotice();
    throw e;
  }
}
