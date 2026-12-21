import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AdminMode } from './config.js';
import { createAdminHttp } from './http/handler.js';
import type { AdminRuntime } from './runtime-types.js';
import type { SetupService } from '../onboarding/service.js';
import type { LocalSettings } from '../onboarding/settings.js';
import type { ArtworkStore } from '../artwork/store.js';
import type { ArtworkApplyResult } from '../artwork/routes.js';
import type { TournamentDirectory } from '../tournaments/directory.js';
import type { EvidenceRouteOptions } from '../evidence/routes.js';
import type { ModerationRouteOptions } from '../moderation/routes.js';
import type { AdminToolsRouteOptions } from '../admin-tools/routes.js';
import type { OpenTournamentSignupResult, TournamentSignupChannelDto } from '@tcg-live/core';

export interface AdminHandlerOptions {
  runtime: AdminRuntime;
  /** The bound loopback port; Host must name it. */
  port: number;
  mode: AdminMode;
  commandsEnabled: boolean;
  /** Guided start: read on every request instead of commandsEnabled (the "Allow dashboard actions" switch). */
  commandsLive?: () => boolean;
  /** Guided start: GET/PUT /api/v1/settings/local. */
  localSettings?: LocalSettings;
  /** Built web assets. Static serving is skipped when absent. */
  webDist?: string;
  /** Demo only: an extra allowed Origin. */
  devOrigin?: string | null;
  /** Demo only: a fixed launch token for E2E tests. */
  fixedLoginToken?: string | null;
  /** Where rotate-link prints the fresh console link. Defaults to stdout. */
  printLoginUrl?: (url: string) => void;
  /** Mounted only by the guided first-start entry. */
  setup?: SetupService;
  discordTokens?: import('../onboarding/token-store.js').DiscordTokenStore;
  artwork?: ArtworkStore;
  applyArtwork?: () => Promise<ArtworkApplyResult>;
  tournaments?: TournamentDirectory;
  launchDemo?: (playerCount?: number) => Promise<string>;
  deleteTournament?: (eventId: string) => Promise<{ cleanupPending: boolean }>;
  openSignup?: (eventId: string, expectedActiveEventId: string | null) => Promise<OpenTournamentSignupResult>;
  signupChannels?: () => Promise<TournamentSignupChannelDto[]>;
  persistentSessions?: boolean;
  /** Match evidence routes; the handler supplies session liveness for playback tickets. */
  evidence?: Omit<EvidenceRouteOptions, 'sessionLive'>;
  /** Moderation settings, flags, helper voice bots and the ops audit routes. */
  moderation?: ModerationRouteOptions;
  /** Admin tools (settings, status, guild metadata and every module in admin-tools/route-registry.ts). */
  adminTools?: Omit<AdminToolsRouteOptions, 'snapshot' | 'listEvents'>;
  /** Ignored local launcher rendezvous; never mounted by direct or demo commands. */
  launcher?: { instanceId: string; secret: string };
}

export interface AdminHandler {
  /** Returns true when the request was handled (including error responses), false to fall through to 404. */
  handle(request: IncomingMessage, response: ServerResponse): boolean;
  /** `http://127.0.0.1:PORT/#login=<token>`, or null before a launch token exists. */
  loginUrl(): string | null;
  /** Replaces the launch token, invalidating the old one, and returns the new link. */
  rotateLoginUrl(): string;
  /** Guided launcher only: atomically claims a browser open or returns null when one is present/recent. */
  claimLauncherOpen?(): string | null;
  /** Ends streams, answers new requests with 503, clears timers, unsubscribes. Idempotent. */
  close(): Promise<void>;
}

/** The admin console's HTTP layer: auth, read routes, the live stream and the static web build. */
export function createAdminHandler(options: AdminHandlerOptions): AdminHandler {
  return createAdminHttp(options);
}
