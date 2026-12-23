// Problems as text for the person using the app, in their language. Most messages come from
// the Rust side in English; whatever has no translation is shown as it is.

import { language, t } from './i18n';

const VERBS: Record<string, string> = {
  copy: 'kopyalanamadı', read: 'okunamadı', save: 'kaydedilemedi', open: 'açılamadı', write: 'yazılamadı', create: 'oluşturulamadı', move: 'taşınamadı',
};

export function errorText(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (language === 'tr') {
    const [, verb, name, why] = /^could not (\w+) (.+?): ([^]*)$/.exec(text) ?? [];
    if (verb in VERBS) return `${name} ${VERBS[verb]}: ${why}`;
  }
  const shown = t(text);
  return shown.charAt(0).toUpperCase() + shown.slice(1);
}
