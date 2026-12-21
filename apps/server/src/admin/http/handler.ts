import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { artworkRoutes } from '../../artwork/routes.js';
import { evidenceRoutes } from '../../evidence/routes.js';
import { moderationRoutes } from '../../moderation/routes.js';
import { adminToolsRoutes } from '../../admin-tools/routes.js';
import { tournamentRoutes } from '../../tournaments/routes.js';
import { localSettingsRoutes } from '../../onboarding/settings.js';
import { AUDIT_PAGE_LIMIT, type Capability, type SessionDto, type SessionGrantDto } from '@tcg-live/core';
import { sessionCapabilities } from '../commands.js';
import type { AdminHandler, AdminHandlerOptions } from '../mount.js';
import { portableControls } from '../../portable.js';
import { readEmptyBody, readJsonBody, readLoginBody, strictObject } from './body.js';
import { commandRoutes } from './routes-commands.js';
import { fail, HttpError, sendJson, sendNoContent, unavailable } from './respond.js';
import { SessionStore, type Session } from './sessions.js';
import { createStaticFiles, isHealthPath } from './static.js';
import { DEFAULT_STREAM_TIMINGS, StreamManager, type StreamTimings } from './stream.js';

/** Test seams; production uses the defaults. */
export interface AdminHttpInternals {
  now?: () => number;
  timings?: Partial<StreamTimings>;
  /** Capabilities held by the local principal. Defaults to decision 4: all of them only when commands are enabled. */
  capabilities?: readonly Capability[];
}

export interface AdminHttp extends AdminHandler {
  /** Open stream count, including streams still reading their first snapshot. */
  readonly streamCount: number;
  /** Whether the stream manager currently holds a runtime subscription. */
  readonly subscribed: boolean;
}

type Access = 'public' | 'session' | Capability;

interface Context {
  request: IncomingMessage;
  response: ServerResponse;
  query: URLSearchParams;
  params: string[];
  session: Session | null;
}

interface Endpoint { access: Access; run(context: Context): Promise<void> }
interface Route { pattern: RegExp; methods: Partial<Record<string, Endpoint>> }

const EVENT_ID = /^[A-Za-z0-9-]{1,64}$/;
const DEFAULT_AUDIT_LIMIT = 200;

const badRequest = (message: string) => new HttpError(400, 'bad_request', message);

function single(query: URLSearchParams, name: string): string | null {
  const values = query.getAll(name);
  if (values.length > 1) throw badRequest(`${name} may be given once.`);
  return values[0] ?? null;
}

function integerParam(query: URLSearchParams, name: string, fallback: number, min: number, max: number): number {
  const raw = single(query, name);
  if (raw === null) return fallback;
  if (!/^\d{1,16}$/.test(raw)) throw badRequest(`${name} must be an integer from ${min} to ${max}.`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw badRequest(`${name} must be an integer from ${min} to ${max}.`);
  return value;
}

function eventIdParam(raw: string | undefined): string {
  if (!raw || !EVENT_ID.test(raw)) throw badRequest('Invalid event ID.');
  return raw;
}

export function createAdminHttp(options: AdminHandlerOptions, internals: AdminHttpInternals = {}): AdminHttp {
  const { runtime, port } = options;
  const now = internals.now ?? Date.now;
  // Re-evaluated on every request: the guided "Allow dashboard actions" switch applies to current sessions.
  const commandsNow = (): boolean => options.commandsLive ? options.commandsLive() : options.commandsEnabled;
  const capabilitiesNow = (): Capability[] => [...(internals.capabilities ?? sessionCapabilities(commandsNow()))];
  const commandsOff = () => new HttpError(403, 'forbidden', 'Dashboard actions are turned off for this console.');
  /** Deleting a draft is a dashboard action too; the directory's other methods are unchanged. */
  const guardedDirectory = (directory: NonNullable<typeof options.tournaments>): NonNullable<typeof options.tournaments> => {
    if (!directory.deleteDraft) return directory;
    const remove = directory.deleteDraft.bind(directory);
    return Object.create(directory, { deleteDraft: { value: async (id: string) => {
      if (!commandsNow()) throw commandsOff();
      return remove(id);
    } } });
  };
  const print = options.printLoginUrl ?? ((url: string) => { process.stdout.write(`Admin console: ${url}\n`); });
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  if (options.mode === 'demo' && options.devOrigin) origins.add(options.devOrigin);
  const statics = createStaticFiles(options.webDist);
  let closed = false;
  // Both first startup and keyed repeated launches claim through the same clock.
  let lastLauncherOpenAtMs = -Infinity;
  let launcherOpenedOnce = false;
  let closing: Promise<void> | null = null;
  /** API requests still being answered; close() drops them so a slow read cannot hold shutdown open. */
  const inFlight = new Set<ServerResponse>();

  const sessions: SessionStore = new SessionStore({
    port, now, fixedLoginToken: options.mode === 'demo' ? options.fixedLoginToken : null,
    persistent: !!options.persistentSessions && options.mode === 'discord',
    onExpire: session => streams.closeSession(session)
  });
  const streams = new StreamManager(runtime, sessions, { ...DEFAULT_STREAM_TIMINGS, ...internals.timings }, now);

  function claimLauncherOpen(): string | null {
    if (closed || !options.launcher || streams.size > 0 || now() - lastLauncherOpenAtMs < 10_000) return null;
    lastLauncherOpenAtMs = now();
    const link = launcherOpenedOnce ? sessions.rotate() : sessions.loginUrl();
    launcherOpenedOnce = true;
    return link;
  }

  const portable = options.mode === 'discord' && options.launcher ? portableControls : null;

  function describe(session: Session): SessionDto {
    return {
      principal: { kind: 'local', id: 'local-admin', label: 'Local admin' },
      capabilities: capabilitiesNow(),
      ...sessions.expiry(session),
      mode: options.mode,
      commandsEnabled: commandsNow(),
      ...(options.launchDemo ? { demoAvailable: true } : {}),
      ...(options.persistentSessions && options.mode === 'discord' ? { persistent: true as const } : {}),
      ...(portable ? { portable: true as const } : {}),
      ...(options.discordTokens ? { discordTokenManagement: true as const } : {}),
      ...(options.setup ? { setup: true as const } : {}),
      ...(options.artwork ? { artwork: true as const } : {}),
      ...(options.tournaments ? { tournaments: true as const } : {}),
      ...(options.evidence ? { evidence: true as const } : {}),
      ...(options.moderation ? { moderation: true as const } : {}),
      ...(options.adminTools ? { adminTools: true as const } : {}),
      ...(options.localSettings ? { localSettings: true as const } : {})
    };
  }

  const routes: Route[] = [
    ...(portable ? [{ pattern: /^\/api\/v1\/portable\/restart$/, methods: {
      POST: { access: 'session' as const, run: async ({ request, response }: Context) => {
        const { version } = strictObject(await readJsonBody(request), ['version']);
        const update = portable.status();
        if (update.state !== 'installed' || update.version !== version)
          throw new HttpError(409, 'conflict', 'Install the update before restarting.');
        response.once('finish', () => portable.restart());
        sendNoContent(response);
      } }
    } }, { pattern: /^\/api\/v1\/portable\/quit$/, methods: {
      POST: { access: 'session' as const, run: async ({ request, response }: Context) => {
        await readEmptyBody(request);
        response.once('finish', () => portable.quit());
        sendNoContent(response);
      } }
    } }, { pattern: /^\/api\/v1\/portable\/update$/, methods: {
      GET: { access: 'session' as const, run: async ({ response }: Context) => sendJson(response, 200, portable.status()) },
      POST: { access: 'session' as const, run: async ({ request, response }: Context) => {
        const { version } = strictObject(await readJsonBody(request), ['version']);
        try { await portable.install(version); }
        catch { throw new HttpError(409, 'conflict', 'Could not install this update. Try again.'); }
        sendJson(response, 200, portable.status());
      } }
    } }] satisfies Route[] : []),
    { pattern: /^\/api\/v1\/session$/, methods: {
      GET: { access: 'session', run: async ({ response, session }) => sendJson(response, 200, describe(session!)) },
      POST: { access: 'public', run: async ({ request, response }) => {
        const candidate = await readLoginBody(request);
        if (closed) throw unavailable();
        const { token, session } = sessions.login(candidate);
        const grant: SessionGrantDto = { token, session: describe(session) };
        sendJson(response, 200, grant);
      } },
      DELETE: { access: 'session', run: async ({ request, response, session }) => {
        await readEmptyBody(request);
        sessions.revoke(session!);
        streams.closeSession(session!);
        sendNoContent(response);
      } }
    } },
    { pattern: /^\/api\/v1\/session\/rotate-link$/, methods: {
      POST: { access: 'session', run: async ({ request, response, session }) => {
        await readEmptyBody(request);
        if (closed) throw unavailable();
        // Every other session ends with the old link; the admin who rotated stays signed in.
        const url = sessions.rotate(session!);
        try { print(url); } catch { /* printing is best effort; the link is still rotated */ }
        sendNoContent(response);
      } }
    } },
    ...(options.launcher && options.mode === 'discord' ? [{ pattern: /^\/api\/v1\/launcher\/open$/,
      methods: { POST: { access: 'public' as const, run: async ({ request, response }: Context) => {
        const supplied = request.headers['x-tcg-instance-key'];
        const expected = options.launcher!.secret;
        const digest = (value: string) => createHash('sha256').update(value).digest();
        if (typeof supplied !== 'string' || !timingSafeEqual(digest(supplied), digest(expected)))
          throw new HttpError(401, 'unauthenticated', 'Launcher identity was not accepted.');
        const body = strictObject(await readJsonBody(request), ['challenge']);
        const challenge = body.challenge;
        if (typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(challenge))
          throw badRequest('Invalid launcher challenge.');
        const instanceId = options.launcher!.instanceId;
        const proof = createHmac('sha256', expected).update(`${instanceId}:${challenge}`).digest('base64url');
        const loginUrl = claimLauncherOpen();
        const present = loginUrl === null;
        sendJson(response, 200, { instanceId, proof, present,
          ...(loginUrl ? { loginUrl } : {}) });
      } } }
    } satisfies Route] : []),
    ...(options.launchDemo ? [{ pattern: /^\/api\/v1\/demo\/launch$/, methods: {
      POST: { access: 'session' as const, run: async ({ request, response, query }: Context) => {
        await readEmptyBody(request);
        if (closed) throw unavailable();
        if (!commandsNow()) throw commandsOff();
        const sample = query.get('players');
        if ([...query.keys()].some(key => key !== 'players') || query.getAll('players').length > 1 ||
            (sample !== null && !['5', '8', '9', '100'].includes(sample))) throw badRequest('Invalid demo roster size.');
        let url: string;
        try { url = await options.launchDemo!(sample === null ? undefined : Number(sample)); }
        catch { throw new HttpError(503, 'unavailable', 'The tournament demo could not be started.'); }
        sendJson(response, 200, { url });
      } }
    } } satisfies Route] : []),
    { pattern: /^\/api\/v1\/status$/, methods: {
      GET: { access: 'dashboard.read', run: async ({ response }) => sendJson(response, 200, runtime.status()) }
    } },
    { pattern: /^\/api\/v1\/events$/, methods: {
      GET: { access: 'dashboard.read', run: async ({ response }) => sendJson(response, 200, await runtime.listEvents()) }
    } },
    { pattern: /^\/api\/v1\/events\/([^/]+)\/snapshot$/, methods: {
      GET: { access: 'dashboard.read', run: async ({ response, params }) =>
        sendJson(response, 200, await runtime.snapshot(eventIdParam(params[0]))) }
    } },
    { pattern: /^\/api\/v1\/events\/([^/]+)\/audit$/, methods: {
      GET: { access: 'dashboard.read', run: async ({ response, params, query }) => {
        const eventId = eventIdParam(params[0]);
        const after = integerParam(query, 'after', 0, 0, Number.MAX_SAFE_INTEGER);
        const limit = integerParam(query, 'limit', DEFAULT_AUDIT_LIMIT, 1, AUDIT_PAGE_LIMIT);
        sendJson(response, 200, await runtime.audit(eventId, after, limit));
      } }
    } },
    { pattern: /^\/api\/v1\/stream$/, methods: {
      GET: { access: 'dashboard.read', run: ({ request, response, session }) => streams.open(request, response, session!) }
    } },
    ...(options.discordTokens ? [{
      pattern: /^\/api\/v1\/discord-token$/, methods: {
        GET: { access: 'session' as const, run: async ({ response }: Context) =>
          sendJson(response, 200, options.discordTokens!.status()) },
        POST: { access: 'session' as const, run: async ({ request, response }: Context) => {
          const body = strictObject(await readJsonBody(request), ['token']);
          sendJson(response, 200, options.discordTokens!.save(body.token));
        } }
      }
    }] satisfies Route[] : []),
    ...(options.setup ? [
      { pattern: /^\/api\/v1\/setup$/, methods: {
        GET: { access: 'session' as const, run: async ({ response }: Context) => sendJson(response, 200, await options.setup!.status()) }
      } },
      { pattern: /^\/api\/v1\/setup\/guilds$/, methods: {
        GET: { access: 'session' as const, run: async ({ response }: Context) => sendJson(response, 200, await options.setup!.guilds()) }
      } },
      { pattern: /^\/api\/v1\/setup\/channels$/, methods: {
        GET: { access: 'session' as const, run: async ({ response, query }: Context) =>
          sendJson(response, 200, await options.setup!.channels(single(query, 'guildId') ?? '')) },
        POST: { access: 'session' as const, run: async ({ request, response }: Context) =>
          sendJson(response, 201, await options.setup!.createChannel(await readJsonBody(request))) }
      } },
      { pattern: /^\/api\/v1\/setup\/check$/, methods: {
        POST: { access: 'session' as const, run: async ({ request, response }: Context) =>
          sendJson(response, 200, await options.setup!.check(await readJsonBody(request))) }
      } },
      { pattern: /^\/api\/v1\/setup\/finish$/, methods: {
        POST: { access: 'session' as const, run: async ({ request, response }: Context) => {
          const result = await options.setup!.finish(await readJsonBody(request));
          // Hand over once the reply is out, or once the client has gone: a dropped connection
          // must not leave setup stuck "in progress" (handover() itself runs at most once).
          let handedOver = false;
          const handover = () => {
            if (handedOver) return;
            handedOver = true;
            void options.setup!.handover().catch(() => {});
          };
          response.once('finish', handover);
          response.once('close', handover);
          if (response.destroyed) handover();
          sendJson(response, 200, result);
        } }
      } }
    ] satisfies Route[] : []),
    ...(options.artwork ? artworkRoutes(options.artwork, options.applyArtwork) : []),
    ...(options.tournaments ? tournamentRoutes(guardedDirectory(options.tournaments),
      () => options.artwork?.describe().activeGame ?? 'one-piece', async game => {
        await options.artwork?.selectGame(game);
        return await options.applyArtwork?.() ?? { status: 'pending', message: 'Existing Discord panels are not available yet.' };
      }, options.openSignup && (async (id, expected) => {
        if (!commandsNow()) throw commandsOff();
        return options.openSignup!(id, expected);
      }), options.signupChannels, options.deleteTournament && (async id => {
        if (!commandsNow()) throw commandsOff();
        return options.deleteTournament!(id);
      })) : []),
    ...(options.localSettings ? localSettingsRoutes(options.localSettings) : []),
    ...(options.evidence ? evidenceRoutes({ ...options.evidence, sessionLive: session => sessions.isLive(session) }) : []),
    ...(options.moderation ? moderationRoutes(options.moderation) : []),
    ...(options.adminTools ? adminToolsRoutes({ ...options.adminTools, snapshot: eventId => runtime.snapshot(eventId),
      listEvents: () => runtime.listEvents() }) : []),
    ...commandRoutes({ runtime, commandsEnabled: commandsNow, can: capability => capabilitiesNow().includes(capability) })
  ];

  async function dispatch(request: IncomingMessage, response: ServerResponse, pathname: string, search: string): Promise<void> {
    let route: Route | undefined;
    let match: RegExpExecArray | null = null;
    for (const candidate of routes) {
      match = candidate.pattern.exec(pathname);
      if (match) {
        route = candidate;
        break;
      }
    }
    if (!route || !match) throw new HttpError(404, 'not_found', 'Not found.');
    const endpoint = route.methods[request.method ?? ''];
    if (!endpoint) {
      throw new HttpError(405, 'method_not_allowed', 'Method not allowed.', { Allow: Object.keys(route.methods).join(', ') });
    }
    let session: Session | null = null;
    if (endpoint.access !== 'public') {
      session = sessions.authenticate(request.headers.authorization);
      if (!session) throw new HttpError(401, 'unauthenticated', 'Sign in with the console link.', { 'WWW-Authenticate': 'Bearer' });
      if (endpoint.access !== 'session' && !capabilitiesNow().includes(endpoint.access)) {
        throw new HttpError(403, 'forbidden', 'This session may not do that.');
      }
    }
    await endpoint.run({ request, response, query: new URLSearchParams(search), params: match.slice(1), session });
  }

  return {
    get streamCount() { return streams.size; },
    get subscribed() { return streams.subscribed; },

    handle(request, response) {
      try {
        const raw = request.url ?? '';
        if (!raw.startsWith('/')) return false;
        const queryAt = raw.indexOf('?');
        const pathname = queryAt === -1 ? raw : raw.slice(0, queryAt);
        if (isHealthPath(pathname)) return false;
        const method = request.method ?? '';
        const readOnly = method === 'GET' || method === 'HEAD';
        const api = pathname === '/api' || pathname.startsWith('/api/');
        if (!closed && !api && (!readOnly || !statics.enabled())) return false;
        if (closed) {
          fail(response, unavailable());
          return true;
        }
        if (!hosts.has((request.headers.host ?? '').toLowerCase())) {
          fail(response, new HttpError(403, 'bad_host', 'Unexpected Host header.'));
          return true;
        }
        if (!api) {
          statics.serve(request, response, pathname);
          return true;
        }
        if (!readOnly && !origins.has(request.headers.origin ?? '')) {
          fail(response, new HttpError(403, 'bad_origin', 'Unexpected Origin header.'));
          return true;
        }
        inFlight.add(response);
        response.on('close', () => inFlight.delete(response));
        dispatch(request, response, pathname, queryAt === -1 ? '' : raw.slice(queryAt + 1))
          .catch(error => fail(response, error, `${method} ${pathname.replace(/^\/api\/v1\/media\/.*/, '/api/v1/media/:ticket')}`))
          .finally(() => inFlight.delete(response));
        return true;
      } catch (error) {
        fail(response, error);
        return true;
      }
    },

    loginUrl: () => sessions.loginUrl(),

    rotateLoginUrl: () => sessions.rotate(),
    ...(options.launcher ? { claimLauncherOpen } : {}),

    close() {
      closed = true;
      closing ??= streams.close().catch(() => {}).then(() => {
        for (const response of inFlight) if (!response.writableEnded) response.destroy();
        inFlight.clear();
      });
      return closing;
    }
  };
}
