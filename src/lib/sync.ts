// Phone and computer on the same Wi-Fi keep each other up to date. The work happens in Rust
// (src-tauri/src/sync); here is when it happens: at start, when the window comes back, every
// few minutes, and when asked.

import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isAndroid, isIOS } from './platform';

export interface SyncPeer {
  id: string;
  name: string;
  last_sync: string | null;
}

export interface SyncReport {
  changed: number;
  files: number;
}

export interface Synced {
  peer: string;
  report: SyncReport;
  paired: boolean;
}

export interface Invitation {
  code: string;
  addresses: string[];
}

/** "Pixel 7" from the browser's description of the phone; a computer knows its own name. */
function phoneName(): string | null {
  if (isIOS) return /iPad|Macintosh/.test(navigator.userAgent) ? 'iPad' : 'iPhone';
  if (!isAndroid) return null;
  return /Android [\d.]+; ([^;)]+?)(?: Build|;|\))/.exec(navigator.userAgent)?.[1] ?? 'Android';
}

/** Android 17 asks the user before an app may talk to devices nearby. Without `ask` it only checks. */
const nearby = (ask: boolean) => (isAndroid ? invoke<boolean>('nearby', { ask }) : Promise.resolve(true));
export async function allowNearby(): Promise<void> {
  if (!(await nearby(true))) throw new Error('Android doesn’t let Strainless reach devices nearby. You can allow it in the phone’s settings.');
}

export const syncStatus = () => invoke<{ name: string; peers: SyncPeer[] }>('sync_status');
export const inviteDevice = () => invoke<Invitation>('sync_invite');
export const stopInviting = () => invoke<void>('sync_stop_inviting');
export const joinDevice = (code: string, address: string) => invoke<SyncReport>('sync_join', { code, address: address.trim() || null });
export const syncNow = (id: string) => invoke<SyncReport>('sync_now', { id });
export const forgetDevice = (id: string) => invoke<void>('sync_forget', { id });

/** What Rust answers when the other device is in the middle of a sync. */
const BUSY = 'the other device is syncing right now; try again in a moment';
/** Saving happens within this time after the last key. */
const TYPING_MS = 5000;
const EVERY_MS = 5 * 60_000;
const AT_MOST_EVERY_MS = 15_000;

/** Syncs by itself, silently: a device that is off or somewhere else is normal, not a problem. */
export function useSync(ready: boolean, onSynced: (s: Synced) => void) {
  const callback = useRef(onSynced);
  callback.current = onSynced;

  useEffect(() => {
    const stop = listen<Synced>('synced', (e) => callback.current(e.payload));
    return () => { void stop.then((off) => off()); };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let last = 0;
    // While someone is typing, both directions wait: the text in the editor isn't all saved yet.
    let typed = 0;
    let told = 0;
    const typing = () => {
      typed = Date.now();
      if (typed - told < 1000) return;
      told = typed;
      void invoke('sync_typing').catch(() => {});
    };
    document.addEventListener('input', typing, true);
    const syncAll = async () => {
      if (Date.now() - last < AT_MOST_EVERY_MS || Date.now() - typed < TYPING_MS) return;
      last = Date.now();
      const { peers } = await syncStatus();
      if (peers.length === 0 || !(await nearby(false))) return;
      for (const peer of peers) {
        await syncNow(peer.id).catch(async (e) => {
          // Both called each other at once. One of them soon tries again.
          if (String(e) !== BUSY) return;
          await new Promise((r) => setTimeout(r, 1000 + Math.random() * 4000));
          await syncNow(peer.id).catch(() => {});
        });
      }
    };
    const again = () => { if (document.visibilityState === 'visible') void syncAll().catch(() => {}); };
    void invoke('sync_start', { name: phoneName() }).then(again, () => {});
    const timer = window.setInterval(again, EVERY_MS);
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('input', typing, true);
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('focus', again);
    };
  }, [ready]);
}
