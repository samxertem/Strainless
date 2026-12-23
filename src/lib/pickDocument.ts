// Picks one document and reads its text, for dialogs that look inside a file before saving anything.

import { open } from '@tauri-apps/plugin-dialog';
import { readDocument, type DocumentText } from './documentText';
import { readPicked, scanPaths } from './files';
import { t } from './i18n';

export interface PickedDocument {
  path: string;
  name: string;
  text: DocumentText;
}

/** Null when cancelled. Throws a sentence for the user when there is no text to read. */
export async function pickDocument(title: string): Promise<PickedDocument | null> {
  const path = await open({ multiple: false, title, filters: [{ name: t('Documents'), extensions: ['pdf', 'docx', 'pptx', 'txt'] }] });
  if (!path || Array.isArray(path)) return null;
  const file = (await scanPaths([path])).files[0];
  const text = file && (await readDocument(file.name, await readPicked(path)));
  if (!text || !text.pages.join('').trim()) throw new Error(t('There is no readable text in this file. If it’s a scan, open it and paste the text instead.'));
  return { path, name: file.name, text };
}
