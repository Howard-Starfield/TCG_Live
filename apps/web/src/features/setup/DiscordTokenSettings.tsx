import { useEffect, useState } from 'react';
import type { DiscordTokenStatusDto } from '@tcg-live/core';
import { useAdminData } from '../../data';
import { Button, Field, Input } from '../../ui';

export function DiscordTokenSettings() {
  const { api } = useAdminData();
  const [status, setStatus] = useState<DiscordTokenStatusDto | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let mounted = true;
    api.request<DiscordTokenStatusDto>('GET', '/discord-token').then(result => {
      if (mounted) setStatus(result);
    }, () => { if (mounted) setError('Could not load the saved token status.'); });
    return () => { mounted = false; };
  }, [api]);

  const save = async () => {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      setStatus(await api.request<DiscordTokenStatusDto>('POST', '/discord-token', { body: { token: value.trim() } }));
      setValue('');
      setSaved(true);
    } catch {
      setError('Could not save the token. Check the pasted value and try again.');
    } finally {
      setSaving(false);
    }
  };

  return <section aria-label="Discord bot token" className="space-y-3 rounded-lg border border-line p-4">
    <p className="text-sm font-semibold">Discord bot token</p>
    {status && <p className="text-sm text-fg-muted">{status.preview
      ? <>Saved token <code>{status.preview}</code></> : 'No token configured.'}</p>}
    <Field label={status?.preview ? 'Replacement token' : 'New bot token'}>
      <Input type="password" autoComplete="new-password" spellCheck={false} maxLength={256}
        value={value} disabled={saving} onChange={event => { setValue(event.target.value); setSaved(false); }} />
    </Field>
    <Button variant="secondary" disabled={!status || !value.trim() || saving}
      onClick={() => void save()}>Save token</Button>
    {status?.restartRequired ? <p role="status">Stop and restart TCG Live to connect with the saved token.</p> :
      saved && <p role="status">Token saved.</p>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </section>;
}
