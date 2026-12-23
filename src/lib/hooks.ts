import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isAndroid } from './platform';

export type ThemePref = 'system' | 'light' | 'dark';
const THEME_KEY = 'strainless.theme';

function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

/** Follows the OS by default; cycling goes system -> light -> dark -> system. */
export function useTheme() {
  const [pref, setPref] = useState<ThemePref>(readThemePref);

  useEffect(() => {
    try {
      localStorage.setItem(THEME_KEY, pref);
    } catch {
      /* storage unavailable: theme just won't be remembered */
    }
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = pref === 'dark' || (pref === 'system' && media.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      if (isAndroid) {
        const color = getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim();
        invoke('set_bars', { color, dark }).catch((e) => console.error('system bars', e));
      }
    };
    apply();
    if (pref !== 'system') return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [pref]);

  const cycle = useCallback(
    () => setPref((p) => (p === 'system' ? 'light' : p === 'light' ? 'dark' : 'system')),
    [],
  );
  return { pref, setPref, cycle };
}

/** Current time, re-rendered every minute so "today"/"overdue" stay correct overnight. */
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * Batches rapid edits (typing) into one save after `delay` ms of quiet.
 * Pending edits are flushed on unmount, so closing the panel mid-sentence loses nothing.
 */
export function useDebouncedSave<P extends object>(save: (patch: P) => void, delay = 500) {
  const pending = useRef<Partial<P>>({});
  const timer = useRef<number | undefined>(undefined);
  const saveRef = useRef(save);
  saveRef.current = save;

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const patch = pending.current;
    pending.current = {};
    if (Object.keys(patch).length > 0) saveRef.current(patch as P);
  }, []);

  const queue = useCallback(
    (patch: Partial<P>) => {
      pending.current = { ...pending.current, ...patch };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, delay);
    },
    [flush, delay],
  );

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    pending.current = {};
  }, []);

  useEffect(() => flush, [flush]);
  // A phone may close an app in the background without warning, so save when it's put away.
  useEffect(() => {
    const onHide = () => document.hidden && flush();
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [flush]);
  return { queue, flush, cancel };
}

/** Longer than editors wait before saving, shorter than sync waits after typing (TYPING_MS in sync.ts). */
const SETTLED_MS = 3000;

/**
 * Text being edited. Keeps what is typed, but follows the saved text when that changes later:
 * then another device has synced. Right after typing, a change is only the editor's own save.
 */
export function useDraft(saved: string): [string, (value: string) => void] {
  const [draft, setDraft] = useState(saved);
  const typedAt = useRef(0);
  useEffect(() => {
    if (Date.now() - typedAt.current > SETTLED_MS) setDraft(saved);
  }, [saved]);
  const type = useCallback((value: string) => {
    typedAt.current = Date.now();
    setDraft(value);
  }, []);
  return [draft, type];
}
