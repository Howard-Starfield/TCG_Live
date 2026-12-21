import { BookOpen, FlaskConical, Images, Laptop, Link2, LogOut, Moon, ShieldAlert, ShieldCheck, Sun } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAdminData, useSession } from '../../data';
import { ConfirmDialog, Dialog, Menu, useToast, type MenuEntry, type Placement, type TriggerProps } from '../../ui';
import { useConsolePreferences } from '../../app/preferences';
import { ArtworkDialog } from '../artwork/ArtworkDialog';
import { ModerationSettings } from '../moderation/ModerationSettings';
import { useModerationAccess } from '../moderation/api';
import { useAdminToolsAccess } from '../admin-tools/api';
import { useShell } from './model';

import { DiscordTokenSettings } from '../setup/DiscordTokenSettings';

export interface AccountMenuProps {
  trigger: (props: TriggerProps) => ReactNode;
  placement?: Placement;
}

/** Theme choice, rotate console link, sign out. */
export function AccountMenu({ trigger, placement = 'bottom-end' }: AccountMenuProps) {
  const session = useSession();
  const { api } = useAdminData();
  const toast = useToast();
  const [preferences, update] = useConsolePreferences();
  const [confirming, setConfirming] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [artworkOpen, setArtworkOpen] = useState(false);
  const [quitOpen, setQuitOpen] = useState(false);
  const [tokensOpen, setTokensOpen] = useState(false);
  const hasArtwork = session.session?.artwork === true;
  const hasModeration = useModerationAccess();
  const [moderationOpen, setModerationOpen] = useState(false);
  const shell = useShell();
  const hasAdminTools = useAdminToolsAccess();

  const rotate = async () => {
    setRotating(true);
    try {
      await session.rotateLink();
      setConfirming(false);
      toast.show({
        title: 'New console link printed in the terminal',
        description: 'The previous link no longer works. This tab stays signed in; open the new link to sign in other tabs.',
        tone: 'success', duration: 9000
      });
    } catch (error) {
      setConfirming(false);
      toast.show({ title: 'Could not rotate the link', description: error instanceof Error ? error.message : undefined, tone: 'danger' });
    } finally {
      setRotating(false);
    }
  };

  const launchDemo = async (playerCount?: number) => {
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    try {
      const { url } = await api.request<{ url: string }>('POST', playerCount ? `/demo/launch?players=${playerCount}` : '/demo/launch', { body: {} });
      if (tab) tab.location.replace(url);
      else window.location.assign(url);
    } catch (error) {
      tab?.close();
      toast.show({ title: 'Could not start tournament demo', description: error instanceof Error ? error.message : undefined, tone: 'danger' });
    }
  };

  const items: MenuEntry[] = [
    { type: 'label', id: 'theme-label', label: 'Theme' },
    { id: 'theme-light', label: 'Light', checked: preferences.theme === 'light', onSelect: () => update({ theme: 'light' }) },
    { id: 'theme-dark', label: 'Dark', checked: preferences.theme === 'dark', onSelect: () => update({ theme: 'dark' }) },
    { id: 'theme-system', label: 'System', checked: preferences.theme === 'system', onSelect: () => update({ theme: 'system' }) },
    { type: 'separator', id: 'sep-1' },
    ...(session.session?.discordTokenManagement ? [{ id: 'discord-token', label: 'Discord bot token…', onSelect: () => setTokensOpen(true) }] : []),
    ...(hasArtwork ? [{ id: 'artwork', label: 'Game artwork…', textValue: 'Game artwork', icon: <Images />,
      onSelect: () => setArtworkOpen(true) }] : []),
    ...(hasModeration ? [{ id: 'moderation', label: 'Moderation & evidence…', textValue: 'Moderation and evidence', icon: <ShieldAlert />,
      onSelect: () => setModerationOpen(true) }] : []),
    ...(hasAdminTools ? [{ id: 'admin-tools', label: 'Admin tools', icon: <ShieldCheck />, onSelect: () => shell.showAdminTools() }] : []),
    ...(session.session?.demoAvailable ? [{ id: 'demo', label: 'Run tournament demo', icon: <FlaskConical />,
      onSelect: () => { void launchDemo(); } },
      ...[5, 8, 9, 100].map(size => ({ id: `demo-${size}`, label: `Demo · ${size} players`, icon: <FlaskConical />,
        onSelect: () => { void launchDemo(size); } }))] : []),
    { id: 'capabilities', label: 'Capabilities & shortcuts', textValue: 'Capabilities and shortcuts', icon: <BookOpen />,
      shortcut: ['?'], onSelect: () => shell.showCapabilities() },
    { id: 'rotate', label: 'Rotate console link…', textValue: 'Rotate console link', icon: <Link2 />, onSelect: () => setConfirming(true) },
    { type: 'separator', id: 'sep-2' },
    ...(session.session?.portable ? [{ id: 'quit', label: 'Quit TCG Live…', onSelect: () => setQuitOpen(true) }] : []),
    { id: 'sign-out', label: 'Sign out', icon: <LogOut />, onSelect: () => { void session.logout(); } }
  ];

  return (
    <>
      <Menu label="Account and theme" items={items} trigger={trigger} placement={placement} />
      {tokensOpen && <Dialog open onClose={() => setTokensOpen(false)} title="Manage Discord bot token"><DiscordTokenSettings /></Dialog>}
      {hasArtwork && <ArtworkDialog open={artworkOpen} onClose={() => setArtworkOpen(false)} />}
      {hasModeration && <ModerationSettings open={moderationOpen} onClose={() => setModerationOpen(false)}
        {...(hasAdminTools ? { onOpenAdminTools: () => { setModerationOpen(false); shell.showAdminTools(); } } : {})} />}
      <ConfirmDialog open={quitOpen} onCancel={() => setQuitOpen(false)}
        onConfirm={() => { void api.request('POST', '/portable/quit', { body: {} }).then(() => setQuitOpen(false),
          () => toast.show({ title: 'Could not quit TCG Live', tone: 'danger' })); }}
        confirmLabel="Quit" title="Quit TCG Live?" description="Stops the bot and its local database. You can reopen the dashboard from TCG Live.exe." />
      <ConfirmDialog open={confirming} onCancel={() => setConfirming(false)} onConfirm={() => { void rotate(); }}
        pending={rotating} confirmLabel="Rotate link" title="Rotate the console link?"
        description="The bot prints a fresh console link in its terminal and the current link stops working. Tabs that are already signed in stay signed in." />
    </>
  );
}

/** Icon for the current theme preference, for menu triggers. */
export function ThemeIcon({ theme }: { theme: 'light' | 'dark' | 'system' }) {
  if (theme === 'light') return <Sun aria-hidden />;
  if (theme === 'dark') return <Moon aria-hidden />;
  return <Laptop aria-hidden />;
}
