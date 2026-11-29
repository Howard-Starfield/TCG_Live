// Glue between runPrivateDiscord and the admin console. Kept out of discord/runtime.ts so it is unit-testable.
import { Events, type Client, type Guild } from 'discord.js';
import type { AdminConfig } from '../config.js';
import { createAdminHandler, type AdminHandler, type AdminHandlerOptions } from '../mount.js';
import { DiscordAdminRuntime, type AdminController, type AdminGateway, type AdminRooms,
  type DiscordAdminRuntimeOptions, type GatewayState } from './discord-runtime.js';
import type { MemberFetcher } from './identity.js';
import type { ArtworkStore } from '../../artwork/store.js';
import { pgTournamentDirectory, type TournamentDirectory } from '../../tournaments/directory.js';
import { runAdminDemo, type AdminDemo } from '../demo.js';
import { dashboardDemoScript } from './demo-runtime.js';
import { ControllerUnavailableError } from '../../discord/controller.js';

export interface DiscordAdminOptions {
  adminConfig: AdminConfig;
  port: number;
  runnerId: string;
  publicMatchRooms: boolean;
  discordTokens?: AdminHandlerOptions['discordTokens'];
  persistentSessions?: boolean;
  launcher?: { instanceId: string; secret: string };
  artwork?: ArtworkStore;
  tournaments?: TournamentDirectory;
  signupChannels?: AdminHandlerOptions['signupChannels'];
  prepareSignupChannel?: Parameters<NonNullable<AdminController['openSignup']>>[3];
  lease?: { isLost(): boolean };
  /** Match evidence routes (mounted when given). */
  evidence?: AdminHandlerOptions['evidence'];
  /** Moderation settings, flags, helper voice bots and ops audit routes (mounted when given). */
  moderation?: AdminHandlerOptions['moderation'];
  /** Admin tools routes (mounted when given). */
  adminTools?: AdminHandlerOptions['adminTools'];
  createRuntime?: (options: DiscordAdminRuntimeOptions) => DiscordAdminRuntime;
  createHandler?: (options: AdminHandlerOptions) => AdminHandler;
  write?: (text: string) => void;
}

export interface DiscordAdmin {
  readonly handler: AdminHandler;
  readonly runtime: DiscordAdminRuntime;
  attachClient(gateway: AdminGateway, members: MemberFetcher | null): void;
  attachController(controller: AdminController): void;
  attachRooms(rooms: AdminRooms): void;
  /** Prints `Admin console: <url>` once, when a launch link exists. */
  announce(): void;
  /** Handler first (ends streams, answers 503), then the runtime. Idempotent; never rejects. */
  close(): Promise<void>;
}

/** Undefined when TCG_ADMIN_CONSOLE is off: the bot then runs exactly as before. */
export function createDiscordAdmin(options: DiscordAdminOptions): DiscordAdmin | undefined {
  if (!options.adminConfig.console) return undefined;
  // Guided start: the config's commandsEnabled is a live getter over the "Allow dashboard actions" switch.
  const local = options.adminConfig.localSettings;
  const live = local ? { commandsLive: () => options.adminConfig.commandsEnabled } : {};
  local?.attachAudit(options.moderation?.audit ?? options.adminTools?.audit);
  const actionsMounted = options.adminConfig.commandsEnabled || !!local;
  const runtime = (options.createRuntime ?? (settings => new DiscordAdminRuntime(settings)))({
    runnerId: options.runnerId, commandsEnabled: options.adminConfig.commandsEnabled, ...live,
    publicMatchRooms: options.publicMatchRooms, ...(options.lease ? { lease: options.lease } : {})
  });
  let attachedController: AdminController | undefined;
  const demos = new Map<number | undefined, Promise<AdminDemo>>();
  const launchDemo = async (playerCount?: number) => {
    if (closing) throw new ControllerUnavailableError('The console is closing.');
    let demo = demos.get(playerCount);
    if (!demo) {
      demo = runAdminDemo({ ephemeral: true, webDist: options.adminConfig.webDist, write: () => {},
        runtime: playerCount === undefined ? { mode: 'interactive', script: dashboardDemoScript() }
          : { mode: 'autoplay', playerCount } }).catch(error => { demos.delete(playerCount); throw error; });
      demos.set(playerCount, demo);
    }
    return (await demo).handler.rotateLoginUrl();
  };
  const handler = (options.createHandler ?? createAdminHandler)({
    runtime, port: options.port, mode: 'discord', commandsEnabled: options.adminConfig.commandsEnabled, ...live,
    ...(local ? { localSettings: local } : {}),
    webDist: options.adminConfig.webDist,
    ...(actionsMounted ? { launchDemo } : {}),
    ...(options.artwork ? { artwork: options.artwork } : {}),
    ...(options.artwork ? { applyArtwork: () => {
      if (options.lease?.isLost()) return Promise.resolve({ status: 'pending' as const, message: 'Bot ownership was lost.' });
      return attachedController?.refreshArtworkExisting?.() ??
        Promise.resolve({ status: 'pending' as const, message: 'Existing Discord panels are not available yet.' });
    } } : {}),
    tournaments: options.tournaments ?? pgTournamentDirectory(() => !!options.lease && !options.lease.isLost()),
    ...(options.signupChannels ? { signupChannels: options.signupChannels } : {}),
    ...(actionsMounted ? { deleteTournament: async id => {
      if (runtime.status().gateway !== 'ready' || !attachedController?.deleteTournament)
        throw new ControllerUnavailableError('Discord is not ready. Retry when the bot reconnects.');
      return attachedController.deleteTournament(id);
    }, openSignup: async (id, expectedId) => {
      if (runtime.status().gateway !== 'ready' || !attachedController?.openSignup)
        throw new ControllerUnavailableError('Discord is not ready. Retry when the bot reconnects.');
      return attachedController.openSignup(id, expectedId, async game => { await options.artwork?.selectGame(game); },
        options.prepareSignupChannel);
    } } : {}),
    discordTokens: options.discordTokens,
    ...(options.persistentSessions ? { persistentSessions: true } : {}),
    ...(options.launcher ? { launcher: options.launcher } : {}),
    ...(options.evidence ? { evidence: options.evidence } : {}),
    ...(options.moderation ? { moderation: options.moderation } : {}),
    ...(options.adminTools ? { adminTools: options.adminTools } : {})
  });
  const write = options.write ?? (text => { process.stdout.write(text); });
  let announced = false;
  let closing: Promise<void> | undefined;
  return {
    handler, runtime,
    attachClient: (gateway, members) => { try { runtime.attachGateway(gateway, members); } catch { /* Console only. */ } },
    attachController: controller => {
      attachedController = controller;
      try { runtime.attachController(controller); } catch { /* Console only. */ }
    },
    attachRooms: rooms => { try { runtime.attachRooms(rooms); } catch { /* Console only. */ } },
    announce() {
      if (announced) return;
      announced = true;
      let url: string | null = null;
      try { url = handler.loginUrl(); } catch { /* No link. */ }
      if (url) write(`Admin console: ${url}\n`);
    },
    close() {
      closing ??= (async () => {
        try { await handler.close(); } catch { /* Shutdown continues. */ }
        await Promise.allSettled([...demos.values()].map(async demo => (await demo).stop()));
        try { await runtime.close(); } catch { /* Shutdown continues. */ }
      })();
      return closing;
    }
  };
}

/** Gateway lifecycle from discord.js shard events. Adds listeners only; no intents or requests. */
export function discordGateway(client: Client): AdminGateway {
  return {
    isReady: () => client.isReady(),
    watch(onChange: (state: GatewayState) => void) {
      const ready = () => onChange('ready');
      const reconnecting = () => onChange('reconnecting');
      const offline = () => onChange('offline');
      client.on(Events.ShardReady, ready);
      client.on(Events.ShardResume, ready);
      client.on(Events.ShardReconnecting, reconnecting);
      client.on(Events.ShardDisconnect, offline);
      client.on(Events.Invalidated, offline);
      return () => {
        client.off(Events.ShardReady, ready);
        client.off(Events.ShardResume, ready);
        client.off(Events.ShardReconnecting, reconnecting);
        client.off(Events.ShardDisconnect, offline);
        client.off(Events.Invalidated, offline);
      };
    }
  };
}

/** One member per REST call (GET /guilds/:guild/members/:user); falls back to the user for former members. */
export function guildMembers(guild: Guild): MemberFetcher {
  return async id => {
    try {
      const member = await guild.members.fetch(id);
      return { displayName: member.displayName, avatarUrl: member.displayAvatarURL({ size: 64 }) };
    } catch (error) {
      if ((error as { code?: number })?.code !== 10007) throw error;   // Unknown Member
    }
    try {
      const user = await guild.client.users.fetch(id);
      return { displayName: user.displayName, avatarUrl: user.displayAvatarURL({ size: 64 }) };
    } catch (error) {
      if ((error as { code?: number })?.code === 10013) return null;   // Unknown User
      throw error;
    }
  };
}
