import { useEffect, useState } from 'react';
import type { PortableUpdateDto } from '@tcg-live/core';
import { useAdminData } from '../../data';
import { Button } from '../../ui';

export function UpdateNotice() {
  const { api } = useAdminData();
  const [update, setUpdate] = useState<PortableUpdateDto | null>(null);
  const [dismissed, dismiss] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let mounted = true;
    const poll = () => api.request<PortableUpdateDto>('GET', '/portable/update')
      .then(next => { if (mounted) setUpdate(next); }).catch(() => {});
    void poll();
    const timer = setInterval(() => { void poll(); }, 15000);
    return () => { mounted = false; clearInterval(timer); };
  }, [api]);
  if (!update?.version || update.version === dismissed) return null;
  const pending = busy || update.state === 'installing';
  const installed = update.state === 'installed';
  const restart = async () => {
    setBusy(true);
    setFailed(false);
    try { await api.request('POST', '/portable/restart', { body: { version: update.version } }); }
    catch { setBusy(false); setFailed(true); }
  };
  const install = async () => {
    setBusy(true);
    setFailed(false);
    try { setUpdate(await api.request<PortableUpdateDto>('POST', '/portable/update', { body: { version: update.version } })); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  return <aside aria-label="Software update" className="fixed bottom-4 left-4 z-50 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-raised p-4 shadow-raised sm:w-80">
    <p role="status" className="font-semibold">{installed ? 'Update installed' : 'New version available'}</p>
    <p className="my-2 text-sm text-fg-muted">{installed ? busy ? 'Restarting TCG Live. The dashboard will reopen when ready.' : 'Restart when your tournament is finished. The bot will briefly disconnect.' :
      'Install TCG Live ' + update.version + ' for your next launch? Your current session stays open.'}</p>
    {(failed || update.state === 'failed') && <p role="alert">{installed ? 'Restart request failed. You can retry or relaunch from the tray.' : 'Installation failed. You can retry.'}</p>}
    <div className="flex gap-2">
      {installed && <Button variant="primary" disabled={pending} onClick={() => void restart()}>Restart and reopen dashboard</Button>}
      {!installed && <Button variant="primary" disabled={pending} onClick={() => void install()}>{pending ? 'Installing…' : 'Install update'}</Button>}
      <Button variant="ghost" disabled={pending} onClick={() => dismiss(update.version!)}>Later</Button>
    </div>
  </aside>;
}
