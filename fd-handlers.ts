// fd-handlers.ts: GET and POST /api/feed/ as one handler. The loader calls it with { request, query, body, config }; a
// 200 is returned as an object (the loader sends it as JSON), every other status as a Response so the body and status
// match what core's own feed answered. Events live in the data folder's feed.log (one line each, see fd-events.ts) and
// are merged with the events of maw-js, fetched over HTTP with a 2 second limit.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import {
  feedTimestampMs, formatLocalFeedLine, normalizeFeedLimit, parseLocalEvent, parseMawEvent, type FeedEvent,
} from './fd-events.ts';
import { DEFAULT_TENANT_ID, TENANT_HEADER, dataDir, tenantFeedPath, tenantOf } from './fd-tenant.ts';

export const MAW_JS_DEFAULT = 'http://localhost:3456';
const FIELDS = ['oracle', 'event', 'project', 'session_id', 'message'] as const;
type Ctx = { request?: Request; query?: Record<string, unknown>; body?: unknown; config?: Record<string, unknown> };
export interface Options {
  /** The data folder holding feed.log. Default: ORACLE_DATA_DIR, else ~/.arra-oracle-v2. */
  dir?: () => string;
  /** Whether this caller may use the feed. Default: everyone. Phase B: the host's session check (PHASE-B.md). */
  authorize?: (c: Ctx) => boolean | Promise<boolean>;
  fetch?: typeof fetch;
}

const json = (body: unknown, status: number) => Response.json(body, { status });
const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

export function createFeed(o: Options = {}) {
  const dir = o.dir ?? dataDir, doFetch = o.fetch ?? fetch;
  let lastWarn = 0;
  // core logged every maw-js failure; with maw-js down that is one line per request, so here at most one a minute.
  const warnMaw = (e: unknown) => {
    if (Date.now() - lastWarn < 60_000) return;
    lastWarn = Date.now();
    console.warn('feed: maw-js feed unavailable:', e instanceof Error ? e.message : e);
  };
  const mawUrl = (c: Ctx) => (process.env.MAW_JS_URL || text(c.config?.MAW_JS_URL) || MAW_JS_DEFAULT).replace(/\/$/, '');

  async function list(c: Ctx, tenantId: string | undefined) {
    try {
      const q = c.query ?? Object.fromEntries(new URL(c.request!.url).searchParams);
      const limit = normalizeFeedLimit(text(q.limit));
      const oracle = text(q.oracle), event = text(q.event), since = text(q.since);
      const feedLog = tenantFeedPath(join(dir(), 'feed.log'), tenantId);
      let all: FeedEvent[] = [];
      if (existsSync(feedLog)) {
        const raw = readFileSync(feedLog, 'utf-8').trim().split('\n').filter(Boolean);
        all.push(...raw.map((line) => parseLocalEvent(line, tenantId)).filter((e): e is FeedEvent => Boolean(e)));
      }
      try {
        const res = await doFetch(`${mawUrl(c)}/api/feed?limit=100`, {
          headers: tenantId ? { [TENANT_HEADER]: tenantId } : undefined,
          signal: AbortSignal.timeout(2000),
        });
        if (res.ok) {
          const data = await res.json() as { events?: unknown };
          if (data.events && Array.isArray(data.events)) {
            all.push(...data.events.map(parseMawEvent).filter((e): e is FeedEvent => Boolean(e))
              .filter((e) => !tenantId || e.tenant_id === tenantId));
          }
        }
      } catch (e) { warnMaw(e); }
      if (oracle) all = all.filter((e) => e.oracle === oracle);
      if (event) all = all.filter((e) => e.event === event);
      if (since) all = all.filter((e) => e.timestamp >= since);
      all.sort((a, b) => feedTimestampMs(b) - feedTimestampMs(a));
      const total = all.length;
      all = all.slice(0, limit);
      const fiveMinAgo = new Date(Date.now() - 5 * 60_000).toISOString().replace('T', ' ').slice(0, 19);
      const active_oracles = [...new Set(all.filter((e) => e.timestamp >= fiveMinAgo).map((e) => e.oracle))];
      return { events: all, total, active_oracles };
    } catch (e: any) {
      return json({ error: e.message, events: [], total: 0 }, 500);
    }
  }

  function create(c: Ctx, tenantId: string | undefined) {
    // core validated the body with a TypeBox schema: no body or null is 422; a string or number slips through and fails the
    // required-fields check with 400; an object must hold strings in its five fields when present (422 otherwise)
    if (c.body === undefined || c.body === null) return json({ ok: false, error: 'body must be an object' }, 422);
    const b = typeof c.body === 'object' ? c.body as Record<string, unknown> : {};
    for (const f of FIELDS) {
      if (b[f] !== undefined && typeof b[f] !== 'string') return json({ ok: false, error: `body.${f} must be a string` }, 422);
    }
    try {
      const { oracle, event, project, session_id, message } = b as Record<string, string | undefined>;
      const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const tenant = tenantId ?? DEFAULT_TENANT_ID;
      const feedLog = tenantFeedPath(join(dir(), 'feed.log'), tenantId);
      let line: string;
      try {
        line = formatLocalFeedLine({ timestamp, tenantId: tenant, oracle, host: hostname(), event, project, sessionId: session_id, message });
      } catch {
        return json({ error: 'Missing required fields: oracle, event' }, 400);
      }
      mkdirSync(dirname(feedLog), { recursive: true });
      appendFileSync(feedLog, line);
      return { success: true, timestamp, tenant_id: tenant };
    } catch (e: any) {
      return json({ error: e.message }, 500);
    }
  }

  /** GET lists, POST appends. Anything else is not routed here (the manifest names GET and POST). */
  async function feed(c: Ctx) {
    let tenantId: string | undefined;
    try { tenantId = c.request ? tenantOf(c.request.headers) : undefined; }
    catch (e) { return json({ success: false, error: e instanceof Error ? e.message : String(e) }, 400); }  // core's outer tenant wrapper answers this shape
    if (o.authorize && !(await o.authorize(c))) return json({ error: 'Unauthorized', requiresAuth: true }, 401);
    const method = (c.request?.method ?? (c.body !== undefined ? 'POST' : 'GET')).toUpperCase();
    return method === 'POST' ? create(c, tenantId) : list(c, tenantId);
  }
  return { feed };
}
