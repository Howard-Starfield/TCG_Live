// Admin API contract v1, shared by apps/server and apps/web.
// Changes during a wave go through the contract-change procedure in docs/ADMIN_DASHBOARD_PLAN.md.

import type { PermissionReportDto, PermissionSummaryDto } from './permissions-contract.js';
import type { SetupMatchRoomsDto } from './match-rooms-contract.js';
import type { TournamentRoleKind, TournamentRolesEnsureResultDto } from './staff-contract.js';

export const ADMIN_API_VERSION = 1 as const;

export type Snowflake = string;               // Discord IDs never become numbers
export const SEATS = ['A', 'B', 'C', 'D'] as const;
export type Seat = typeof SEATS[number] | `P${number}`;
export function isSeatId(value: unknown): value is Seat {
  return typeof value === 'string' && /^(?:[ABCD]|P[1-9]\d*)$/.test(value);
}
export const MATCH_IDS = ['M1', 'M2'] as const;
export type MatchId = `M${number}`;
export function isMatchId(value: unknown): value is MatchId {
  return typeof value === 'string' && /^M[1-9]\d*$/.test(value);
}
export type CardSlot = 'checkin' | MatchId;
export type MatchPhase = 'setup' | 'running' | 'paused' | 'expired' | 'final';

export const CAPABILITIES = ['dashboard.read', 'event.publish', 'signup.manage',
  'match.judge', 'match.correct', 'panels.refresh',
  'evidence.read', 'evidence.manage', 'moderation.manage',
  /** Admin tools: member search/profiles, ban list, cases and logs (read). */
  'members.read',
  /** Admin tools: ban, kick, timeout, warn, notes, purge, lock and slowmode. */
  'members.moderate',
  /** Admin tools: settings, stickies, tickets, button roles, bulk roles and announcements. */
  'server.manage'] as const;
export type Capability = typeof CAPABILITIES[number];

export interface PrincipalDto { kind: 'local'; id: 'local-admin'; label: string }
export interface SessionDto {
  principal: PrincipalDto; capabilities: Capability[];
  /** Null only for guided sessions that last until logout, eviction or process stop. */
  expiresAtMs: number | null; idleExpiresAtMs: number | null;
  mode: 'discord' | 'demo'; commandsEnabled: boolean;
  demoAvailable?: boolean;
  /** Guided local runtime only; valid until logout, eviction or process stop. */
  persistent?: true;
  /** Guided first-start mode; setup actions are not match-command capabilities. */
  setup?: true;
  /** Authenticated game artwork settings are mounted in this runtime. */
  artwork?: true;
  discordTokenManagement?: true;
  portable?: true;
  /** The separate tournament directory is available to this session. */
  tournaments?: true;
  /** Match evidence routes are mounted in this runtime. */
  evidence?: true;
  /** Moderation settings, flags and voice bot routes are mounted in this runtime. */
  moderation?: true;
  /** Admin tools routes (members, cases, stickies, tickets, roles, announcements, logs) are mounted. */
  adminTools?: true;
  /** Guided start: GET/PUT /api/v1/settings/local (Allow dashboard actions, voice monitoring) is mounted. */
  localSettings?: true;
}
export interface PortableUpdateDto { current: string; version: string | null; state: 'idle' | 'available' | 'installing' | 'installed' | 'failed' }

export interface DiscordTokenStatusDto { preview: string | null; restartRequired: boolean }

export interface SessionGrantDto { token: string; session: SessionDto }   // bearer token; kept in sessionStorage

export interface SetupSelectionDto {
  guildId: Snowflake; channelId: Snowflake;
  /** Null only for a frozen legacy event that uses the signup channel for match chat. */
  matchChannels: Record<'M1' | 'M2', Snowflake> | null;
  adminId: Snowflake; publicMatchRooms: boolean;
  /** Where the bot's match room pool goes. Absent on legacy selections. */
  matchRooms?: SetupMatchRoomsDto;
}
export interface SetupGuildDto { id: Snowflake; name: string; ownerId: Snowflake }
export interface SetupChannelDto {
  id: Snowflake; name: string; category: string | null; type: 'text' | 'voice' | 'category';
}
/** Creates a top-level text or voice channel in the chosen server during setup. */
export interface SetupChannelCreateDto { guildId: Snowflake; name: string; type: 'text' | 'voice' }
export interface SetupCapabilityDto {
  slot: 'signup' | 'rooms' | MatchId; channelId: Snowflake; channelName: string;
  missing: string[];
}
export interface SetupCheckDto {
  valid: boolean; frozen: boolean; botName: string | null;
  capabilities: SetupCapabilityDto[]; issues: string[]; guide: string;
  notice: 'none' | 'posted' | 'pending' | 'cannot_post';
  /** The same issues the Admin tools permission card shows, limited to what setup needs, plus the invite links. */
  permissions?: PermissionReportDto | null;
}
export interface SetupStatusDto {
  prerequisite: string | null; activeEventId: string | null;
  selection: SetupSelectionDto | null; frozen: boolean;
  botName: string | null; check: SetupCheckDto | null;
  openingDashboard: boolean; handoverError?: string | null;
}
export interface SetupFinishDto { openingDashboard: true; eventId: string; roles?: TournamentRolesEnsureResultDto; rooms?: { problem: string | null } }

export interface RuntimeStatusDto {
  mode: 'discord' | 'demo'; bootId: string; buildId: string;
  serverTimeMs: number; startedAtMs: number;
  gateway: 'ready' | 'connecting' | 'reconnecting' | 'offline' | 'not_applicable';
  database: 'ready' | 'unavailable' | 'not_configured';
  lease: 'held' | 'lost' | 'not_applicable';
  cards: { updatePending: boolean };
  rooms: { enabled: boolean; warning: string | null };
  commandsEnabled: boolean;
  /** Bot permission check summary (Discord runtime with admin tools, and the demo); absent or null otherwise. */
  permissions?: PermissionSummaryDto | null;
}

export interface EventSummaryDto {            // session-backed events only; CLI rehearsal events are not listed
  eventId: string; status: 'active' | 'retired'; kind: 'legacy' | 'signup';
  createdAtMs: number; retiredAtMs: number | null; version: number;
}

export interface MemberDto { id: Snowflake; displayName: string | null; avatarUrl: string | null }

export type JudgeReason = 'dispute' | 'called' | 'expired';
export const JUDGE_REQUEST_CATEGORIES = {
  rules: 'Rules or card interaction',
  game_state: 'Game state or scoring',
  technical: 'Camera, audio or connection',
  opponent: 'Opponent or conduct',
  timing: 'Timer or extra time',
  other: 'Other'
} as const;
export type JudgeRequestCategory = keyof typeof JUDGE_REQUEST_CATEGORIES;
export interface JudgeRequestInput { category: JudgeRequestCategory; description: string }
export const MAX_JUDGE_REQUEST_LENGTH = 500;
export function isJudgeRequestCategory(value: unknown): value is JudgeRequestCategory {
  return typeof value === 'string' && Object.hasOwn(JUDGE_REQUEST_CATEGORIES, value);
}
export type MatchAdminAction = 'resolve' | 'correct' | 'judgeResume' | 'judgeClose';
export type EventAdminAction = 'publish' | 'signupClose' | 'signupReopen' | 'signupRemove';

export interface ClockDto {
  durationMs: number; remainingMs: number; runningSinceMs: number | null;
  state: 'running' | 'frozen' | 'interrupted';  // interrupted: persisted running clock owned by another process
}

export interface MatchJudgeDto {
  reasons: JudgeReason[];
  sinceMs: number;
  raisedBy: Seat[];
  requests?: Array<JudgeRequestInput & { seat: Seat; requestedAtMs: number }>;
}

export interface ProposalDto { revision: number; winner: Seat; reporter: Seat; decision: 'open' | 'disputed' }

export interface MatchDto {
  id: MatchId; seats: [Seat, Seat]; mode: 'CAM'; phase: MatchPhase;
  ready: Seat[]; clock: ClockDto;
  pauseGeneration: number; resumeConsents: Seat[];
  judge: MatchJudgeDto | null;                 // null exactly when judgeAttention is false
  proposal: ProposalDto | null;
  finalWinner: Seat | null;
  finalSource: null | 'agreed' | 'admin';      // confirmedBy present -> agreed
  confirmedBy: Seat | null;
  adminActions: MatchAdminAction[];            // computed from the domain rules
  /** True when the operator is seated in this match, so rulings on it are blocked (adminActions is empty). */
  staffConflict?: true;
}

export interface StandingDto { seat: Seat; points: number; rating: number }

export type EventStage = 'signup' | 'checkin' | 'live' | 'complete';

export interface DiscordCardDto { messageId: Snowflake | null; repostSuspended: boolean }

export interface EventSnapshotDto {
  eventId: string; version: number; panelRevision: number;
  status: 'active' | 'retired'; kind: 'legacy' | 'signup';
  createdAtMs: number; retiredAtMs: number | null;
  game: string; durationMs: number; startsAtMs?: number; points: { win: number; loss: number };
  stage: EventStage;
  signup: null | { status: 'open' | 'assigned'; capacity: number; roster: Snowflake[] };
  seats: Record<Seat, Snowflake | null>;
  pairingBye?: Seat;
  /** The event's top cut size (4, 8 or 16), from its Swiss rules. Absent for the four-seat practice fixture. */
  topCut?: number;
  dynamicRound?: boolean;
  adminId: Snowflake;
  members: Record<Snowflake, MemberDto>;       // roster, seats, admin, and members named in the audit
  checkins: Seat[]; published: boolean;
  matches: MatchDto[];
  standings: StandingDto[];
  adminActions: EventAdminAction[];
  discord: {
    guildId: Snowflake; channelId: Snowflake;
    matchChannels: Partial<Record<MatchId, Snowflake>> | null; publicMatchRooms: boolean;
    cards: Record<CardSlot, DiscordCardDto>;
  };
}

/** The Discord staff member behind an admin action (TCG Organizer or Judge). role is null for legacy rows. */
export interface StaffActorDto {
  memberId: Snowflake; role: TournamentRoleKind | null; via: string;
  name: string | null; username: string | null; roleName: string | null;
}

export type ActorDto =
  | { kind: 'player'; seat: Seat }
  | { kind: 'member'; memberId: Snowflake }
  | { kind: 'admin'; staff?: StaffActorDto }
  | { kind: 'system'; source: 'timer' | 'scheduler' };      // mapped from principal_kind = 'system'

// Sanitized copy of the stored domain command.
export interface CommandDto {
  judgeRequest?: JudgeRequestInput;
  delayMinutes?: number;
  type: string; matchId?: MatchId; winner?: Seat; reason?: string; memberId?: Snowflake;
  /** checkinFor: the seat checked in by the organizer. */
  seat?: Seat;
  revision?: number; expectedRevision?: number; pauseGeneration?: number;
}

export type AuditVia = 'discord' | 'web' | 'system' | 'cli';

export interface AuditEntryDto {              // applied commands only
  sequence: number; commandId: string; occurredAtMs: number; actor: ActorDto;
  via: AuditVia;                              // principal_kind; null -> 'cli'
  principalId: string | null;
  command: CommandDto; result: string; mode: 'CAM' | null;
}

export type StreamEventDto =
  | { type: 'hello'; apiVersion: typeof ADMIN_API_VERSION; buildId: string; bootId: string;
      status: RuntimeStatusDto; activeEventId: string | null }
  | { type: 'change'; eventId: string; version: number; panelRevision: number;
      snapshot: EventSnapshotDto; audit: AuditEntryDto[] }
  | { type: 'status'; status: RuntimeStatusDto }
  | { type: 'heartbeat'; serverTimeMs: number };

export type StreamEventType = StreamEventDto['type'];

/**
 * Encodes one stream event in the pinned wire format: `event:`, an `id:` line only when given
 * (change events), then single-line JSON `data:`. The server writes these and the web parser reads them.
 */
export function formatStreamFrame(event: StreamEventDto, id?: string): string {
  return `event: ${event.type}\n${id ? `id: ${id}\n` : ''}data: ${JSON.stringify(event)}\n\n`;
}

/** Stream event IDs are `<bootId>.<eventId>.<version>.<panelRevision>`. */
export interface StreamCursor { bootId: string; eventId: string; version: number; panelRevision: number }

export function formatStreamId(cursor: StreamCursor): string {
  return `${cursor.bootId}.${cursor.eventId}.${cursor.version}.${cursor.panelRevision}`;
}

export function parseStreamId(raw: string | null | undefined): StreamCursor | null {
  if (!raw) return null;
  const match = /^([A-Za-z0-9-]{1,64})\.([A-Za-z0-9-]{1,64})\.(\d{1,9})\.(\d{1,9})$/.exec(raw.trim());
  if (!match) return null;
  return { bootId: match[1]!, eventId: match[2]!, version: Number(match[3]), panelRevision: Number(match[4]) };
}

// Wave 3
export type AdminCommandDto =
  | { type: 'publish' }
  | { type: 'delayStart'; delayMinutes: number }
  | { type: 'signupClose' }
  | { type: 'signupReopen' }
  | { type: 'signupRemove'; memberId: Snowflake }
  /** Organizer adds a member to the open signup (next wave). */
  | { type: 'signupAdd'; memberId: Snowflake }
  /** Organizer checks a seated player in (next wave). */
  | { type: 'checkinFor'; seat: Seat }
  | { type: 'judgeResume'; matchId: MatchId; reason: string }
  /** Closes a judge request with the admin's note; refused for a disputed proposal (that needs resolve). */
  | { type: 'judgeClose'; matchId: MatchId; reason: string }
  | { type: 'resolve'; matchId: MatchId; winner: Seat; reason: string }
  | { type: 'correct'; matchId: MatchId; winner: Seat; reason: string };

export interface CommandPreconditionDto {
  eventVersion?: number;                                     // publish
  match?: { matchId: MatchId; phase: MatchPhase; proposalRevision: number | null;
            finalWinner: Seat | null; pauseGeneration: number };  // judgeResume, judgeClose, resolve, correct
  signup?: { status: 'open' | 'assigned'; rosterSize: number };   // signup commands
}

export interface AdminCommandRequestDto {
  commandId: string;                                         // UUID v4 from the browser
  eventId: string; command: AdminCommandDto; precondition: CommandPreconditionDto;
}
export interface AdminCommandResultDto {
  applied: boolean; result: string; version: number;
  cards: 'updated' | 'pending'; roomWarning: string | null;
  staffWarning?: string | null;
}
export interface PanelRefreshRequestDto { eventId: string }   // must be the active event
export interface PanelRefreshResultDto { cards: 'refreshed' | 'pending'; roomWarning: string | null }
export const ADMIN_REASON_MAX_LENGTH = 500;                    // after trimming; at least 1 character

export const COMMAND_CAPABILITY: Record<AdminCommandDto['type'], Capability> = {
  publish: 'event.publish', delayStart: 'event.publish', signupClose: 'signup.manage', signupReopen: 'signup.manage',
  signupRemove: 'signup.manage', signupAdd: 'signup.manage', checkinFor: 'signup.manage', judgeResume: 'match.judge', judgeClose: 'match.judge', resolve: 'match.judge',
  correct: 'match.correct'
};

export type ErrorCode = 'unauthenticated' | 'forbidden' | 'bad_host' | 'bad_origin'
  | 'bad_request' | 'not_found' | 'method_not_allowed' | 'conflict' | 'rule'
  | 'unavailable' | 'too_many_requests' | 'internal';
export interface ErrorDto { error: { code: ErrorCode; message: string }; snapshot?: EventSnapshotDto }

export const API_PREFIX = '/api/v1' as const;
export const AUDIT_PAGE_LIMIT = 500;
export const STREAM_RESUME_AUDIT_LIMIT = 200;
