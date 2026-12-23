// The interface in English and Turkish. The English text is the key, so code stays readable:
//   t('Add {n} topics', { n: 3 })
// Turkish lives in tr.ts; tests/i18n.test.ts checks that nothing is missing there.

import { TR } from './tr';

export type Language = 'en' | 'tr';

const STORAGE_KEY = 'strainless.language';

function initial(): Language {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'tr') return saved;
    return navigator.language.toLowerCase().startsWith('tr') ? 'tr' : 'en';
  } catch {
    return 'en'; // tests, where there is no browser
  }
}

/** Read once at start: changing the language reloads the window, so no text can stay behind. */
export const language: Language = initial();
export const locale = language === 'tr' ? 'tr-TR' : 'en-GB';

// Capital letters follow the language too: "i" becomes "İ" in Turkish.
if (typeof document !== 'undefined') document.documentElement.lang = language;

/**
 * Settles the language on the first start of a version that has one. Someone who already used
 * the app keeps it in English; only a new app follows the system. Returns false when reloading.
 */
export function settleLanguage(hasData: boolean): boolean {
  if (localStorage.getItem(STORAGE_KEY)) return true;
  if (hasData && language !== 'en') {
    setLanguage('en');
    return false;
  }
  localStorage.setItem(STORAGE_KEY, language);
  return true;
}

export function setLanguage(next: Language): void {
  localStorage.setItem(STORAGE_KEY, next);
  window.location.reload();
}

type Vars = Record<string, string | number>;

const fill = (text: string, vars?: Vars) => (vars ? text.replace(/\{(\w+)\}/g, (all, name: string) => String(vars[name] ?? all)) : text);

export function translate(to: Language, text: string, vars?: Vars): string {
  return fill(to === 'tr' ? (TR[text] ?? text) : text, vars);
}

export const t = (text: string, vars?: Vars): string => translate(language, text, vars);

/** Picks the singular or plural text by `n`, which is also available as {n}. */
export const tn = (n: number, one: string, many: string, vars?: Vars): string => t(n === 1 ? one : many, { n, ...vars });
