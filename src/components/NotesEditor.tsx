import { MarkdownEditor } from './MarkdownEditor';
import { t } from '../lib/i18n';

interface Props {
  value: string;
  onChange: (value: string) => void;
}

/** An item's notes: markdown with code blocks, checklists and links. */
export function NotesEditor({ value, onChange }: Props) {
  return <MarkdownEditor label={t('Notes')} value={value} onChange={onChange} minHeight={200} />;
}
