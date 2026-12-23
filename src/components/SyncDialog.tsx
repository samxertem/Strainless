import { useCallback, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { ask } from '@tauri-apps/plugin-dialog';
import { Laptop, RefreshCw, Smartphone } from 'lucide-react';
import { allowNearby, forgetDevice, inviteDevice, joinDevice, stopInviting, syncNow, syncStatus, type Invitation, type SyncPeer, type Synced } from '../lib/sync';
import { errorText } from '../lib/errors';
import { locale, t, tn } from '../lib/i18n';
import { Button, FieldLabel, inputClass, Modal } from './ui';
import { Sloth } from './Sloth';

const when = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

const outcome = (r: { changed: number; files: number }) => {
  if (r.changed + r.files === 0) return t('Both devices are the same.');
  const parts = [r.changed > 0 && tn(r.changed, '1 change', '{n} changes'), r.files > 0 && tn(r.files, '1 file', '{n} files')].filter(Boolean);
  return t('Came over: {what}.', { what: parts.join(', ') });
};

/** Introducing two devices, and the ones that already know each other. */
export function SyncDialog({ onClose }: { onClose: () => void }) {
  const [peers, setPeers] = useState<SyncPeer[] | null>(null);
  const [mode, setMode] = useState<'start' | 'show' | 'type'>('start');
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [code, setCode] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(() => syncStatus().then((s) => setPeers(s.peers), (e) => setMessage(errorText(e))), []);
  useEffect(() => {
    void load();
    const stop = listen<Synced>('synced', (e) => {
      void load();
      if (!e.payload.paired) return;
      setMode('start');
      setMessage(`${t('Connected with {name}.', { name: e.payload.peer })} ${outcome(e.payload.report)}`);
    });
    return () => {
      void stop.then((off) => off());
      void stopInviting();
    };
  }, [load]);

  const attempt = async (what: string, op: () => Promise<void>) => {
    setBusy(what);
    setMessage(null);
    try {
      await op();
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const show = () => attempt('show', async () => { await allowNearby(); setInvitation(await inviteDevice()); setMode('show'); });
  const back = () => { void stopInviting(); setMode('start'); setMessage(null); };
  const forget = async (p: SyncPeer) => {
    const ok = await ask(t('Stop syncing with {name}? Everything stays on both devices; they just don’t update each other any more.', { name: p.name }),
      { title: t('Disconnect'), kind: 'info', okLabel: t('Disconnect'), cancelLabel: t('Cancel') });
    if (ok) await attempt(p.id, async () => { await forgetDevice(p.id); await load(); });
  };

  return (
    <Modal title={t('Phone and computer')} onClose={onClose}>
      <div className="p-5">
        {mode === 'start' && peers !== null && (
          <>
            {peers.length === 0 ? (
              <div className="text-center">
                <Sloth pose="hang" size={130} className="mx-auto -mt-5" />
                <p className="mt-3 text-sm text-ink">{t('Have the same courses, tasks, files and notes on both devices.')}</p>
                <p className="mt-1 text-xs text-muted">{t('They meet directly over your Wi-Fi, encrypted. No account, and nothing goes through the internet.')}</p>
              </div>
            ) : (
              <ul className="space-y-2">
                {peers.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-ink">{p.name}</div>
                      <div className="text-xs text-muted">{p.last_sync ? t('Last synced {when}', { when: when.format(new Date(p.last_sync)) }) : t('Not synced yet')}</div>
                    </div>
                    <Button onClick={() => void attempt(p.id, async () => setMessage(outcome(await syncNow(p.id))))} disabled={busy !== null}>
                      <RefreshCw size={14} className={busy === p.id ? 'animate-spin' : ''} /> {t('Sync now')}
                    </Button>
                    <button type="button" onClick={() => void forget(p)} className="text-xs text-muted hover:text-ink">{t('Disconnect')}</button>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
              <Choice icon={<Laptop size={18} />} title={t('Show a code')} text={t('Here, to type in on the other device')} onClick={() => void show()} disabled={busy !== null} />
              <Choice icon={<Smartphone size={18} />} title={t('Type a code')} text={t('The one the other device shows')} onClick={() => { setMode('type'); setMessage(null); }} disabled={busy !== null} />
            </div>
            <p className="mt-4 text-xs text-muted">{t('Afterwards they sync by themselves whenever Strainless is open on both. University Wi-Fi often keeps devices apart; at home or on your phone’s hotspot it works.')}</p>
          </>
        )}

        {mode === 'show' && invitation && (
          <div className="text-center">
            <p className="text-sm text-muted">{t('Open Strainless on the other device, go to Settings, Phone and computer, Type a code, and enter:')}</p>
            <div className="mt-4 rounded-2xl bg-accent-soft py-5 font-mono text-3xl font-semibold tracking-widest text-ink select-text max-md:text-2xl">{invitation.code}</div>
            <p className="mt-4 text-xs text-muted">
              {t('Waiting for the other device…')}
              {invitation.addresses.length > 0 && <><br />{t('If it asks for an address: {address}', { address: invitation.addresses.join('  ·  ') })}</>}
            </p>
            <div className="mt-5"><Button onClick={back}>{t('Back')}</Button></div>
          </div>
        )}

        {mode === 'type' && (
          <form onSubmit={(e) => { e.preventDefault(); void attempt('join', async () => { await allowNearby(); await joinDevice(code, address); }); }}>
            <FieldLabel>{t('Code from the other device')}</FieldLabel>
            <input autoFocus value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoCorrect="off" spellCheck={false}
              placeholder="ABCDE-FGH23" className={`${inputClass} font-mono text-lg tracking-widest`} />
            <details className="mt-3" open={address !== '' || undefined}>
              <summary className="cursor-default text-xs text-muted">{t('The devices don’t find each other?')}</summary>
              <div className="mt-2">
                <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t('Address shown under the code, like 192.168.1.20')} aria-label={t('Address of the other device')} className={inputClass} />
              </div>
            </details>
            <div className="mt-5 flex gap-2">
              <Button type="submit" variant="primary" disabled={busy !== null || code.replace(/[^A-Za-z0-9]/g, '').length !== 10}>{busy === 'join' ? t('Connecting…') : t('Connect')}</Button>
              <Button onClick={back} disabled={busy !== null}>{t('Back')}</Button>
            </div>
          </form>
        )}

        {message && <p className="mt-4 rounded-lg bg-surface-2 px-3 py-2.5 text-sm text-ink" role="status">{message}</p>}
      </div>
    </Modal>
  );
}

function Choice({ icon, title, text, onClick, disabled }: { icon: React.ReactNode; title: string; text: string; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-left hover:border-accent/60 disabled:opacity-50">
      <span className="text-accent">{icon}</span>
      <span>
        <span className="block text-sm font-medium text-ink">{title}</span>
        <span className="block text-xs text-muted">{text}</span>
      </span>
    </button>
  );
}
