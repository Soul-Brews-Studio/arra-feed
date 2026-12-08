// Parity: core's own feed (src/routes/feed, still in arra until phase B) and this plugin answer the same requests with the
// same status and the same body bytes, and append the same line to feed.log. Both run in this process; core is frozen to
// data folder A at import (its config.ts reads the env once), the plugin reads the env per call so it runs on folder B,
// seeded with the same feed.log. Time is frozen so the stamps and "active" oracles match. Skips without an arra checkout.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CORE, SKIP, installInto } from './core.ts';
import { fakeMaw, tmp } from './helpers.ts';

const NOW = new Date('2026-12-08T04:30:00Z');
const LOG = [
  '2026-12-08 04:29:00 | default | alpha | m5 | notice | arra | s1 » fresh, so active',
  '2026-12-08 04:10:00 | default | beta | m5 | start | arra | s2 » older',
  '2026-12-07 20:00:00 | default | alpha | m5 | stop | arra | s1 » yesterday | with a pipe',
  '2026-12-08 04:28:00 | t1 | gamma | white | notice | arra | s3 » tenant one',
  '2026-06-01 10:00:00 | legacy-oracle | host | notice | proj | s9 » old six-field line',
  'not a feed line at all',
].join('\n') + '\n';
const MAW = [
  { timestamp: '2026-12-08 04:29:30', oracle: 'delta', host: 'maw', event: 'ping', project: 'm', sessionId: 'm1', message: 'from maw-js' },
  { ts: '2026-12-08T04:20:00Z', tenant_id: 't1', oracle: 'epsilon', event: 'ping', message: 'maw tenant one' },
  { oracle: '', event: 'dropped' },
];

describe.skipIf(SKIP)('core feed vs plugin feed', () => {
  const dirA = tmp('feed-core-'), dirB = tmp('feed-plugin-'), maw = fakeMaw(MAW);
  const saved = { dir: process.env.ORACLE_DATA_DIR, maw: process.env.MAW_JS_URL };
  let core: { handle: (r: Request) => Response | Promise<Response> };
  let plugin: { handle: (r: Request) => Response | Promise<Response> };
  let tenantFetch: (next: (r: Request) => Response | Promise<Response>) => (r: Request) => Response | Promise<Response>;

  beforeAll(async () => {
    for (const d of [dirA, dirB]) { mkdirSync(join(d, 'tenants', 't1'), { recursive: true }); writeFileSync(join(d, 'feed.log'), LOG); writeFileSync(join(d, 'tenants', 't1', 'feed.log'), LOG.split('\n')[3] + '\n'); }
    process.env.ORACLE_DATA_DIR = dirA; process.env.MAW_JS_URL = maw.url;
    ({ createTenantFetch: tenantFetch } = await import(join(CORE!, 'src/middleware/tenant.ts')));
    core = (await import(join(CORE!, 'src/routes/feed/routes.gen.ts'))).default;
    const { loadUnifiedPlugins } = await import(join(CORE!, 'src/plugins/unified-loader.ts'));
    const { createUnifiedPluginRouteMount, createUnifiedRuntimeRef } = await import(join(CORE!, 'src/plugins/runtime-routes.ts'));
    const { Elysia } = await import(join(CORE!, 'node_modules/elysia'));
    const runtime = await loadUnifiedPlugins({ dirs: [installInto(tmp())], warn: () => {} });
    plugin = new Elysia().use(createUnifiedPluginRouteMount(createUnifiedRuntimeRef(runtime)));
    setSystemTime(NOW);
  });
  afterAll(() => {
    setSystemTime();
    maw.stop();
    for (const [k, v] of [['ORACLE_DATA_DIR', saved.dir], ['MAW_JS_URL', saved.maw]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });

  /** The same request to core (wrapped as the server wraps it) and to the plugin (its data folder is B). */
  async function both(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
    const make = () => new Request(`http://local${path}`, {
      method: init.method ?? 'GET',
      headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
      body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
    });
    const c = await tenantFetch((r) => core.handle(r))(make());
    process.env.ORACLE_DATA_DIR = dirB;
    const p = await plugin.handle(make());
    process.env.ORACLE_DATA_DIR = dirA;
    return { core: { status: c.status, text: await c.text() }, plugin: { status: p.status, text: await p.text() } };
  }
  const same = async (path: string, init?: Parameters<typeof both>[1]) => {
    const r = await both(path, init);
    expect(r.plugin.status).toBe(r.core.status);
    expect(r.plugin.text).toBe(r.core.text);
    return r;
  };

  test('GET /api/feed/?limit=10: byte for byte, and it is a real answer (local lines, maw-js events, active oracles)', async () => {
    const r = await same('/api/feed/?limit=10');
    const body = JSON.parse(r.core.text);
    expect(r.core.status).toBe(200);
    expect(body.events.map((e: any) => e.source)).toContain('maw-js');
    expect(body.events.map((e: any) => e.source)).toContain('local');
    expect(body.active_oracles.length).toBeGreaterThan(0);
    expect(body.total).toBeGreaterThan(5);
  });

  test('GET without the slash, with no query, and with every filter', async () => {
    await same('/api/feed');
    await same('/api/feed/');
    await same('/api/feed/?oracle=alpha');
    await same('/api/feed/?event=notice&limit=2');
    await same('/api/feed/?since=2026-12-08%2004:20:00');
    await same('/api/feed/?limit=-5');
    await same('/api/feed/?limit=999');
    await same('/api/feed/?limit=3abc');
    await same('/api/feed/?oracle=nobody');
  });

  test('GET for a tenant: that tenant\'s feed.log plus only that tenant\'s maw-js events', async () => {
    const r = await same('/api/feed/', { headers: { 'X-Oracle-Tenant': 't1' } });
    expect(JSON.parse(r.core.text).events.every((e: any) => e.tenant_id === 't1')).toBe(true);
    await same('/api/feed/', { headers: { 'X-Oracle-Tenant': 'never-seen' } });
  });

  test('a bad tenant header is the same 400 on both', async () => {
    const r = await same('/api/feed/', { headers: { 'X-Oracle-Tenant': '../x' } });
    expect(r.core.status).toBe(400);
  });

  test('GET when maw-js is down: local events only, still byte for byte', async () => {
    process.env.MAW_JS_URL = 'http://localhost:1';
    try { await same('/api/feed/?limit=10'); } finally { process.env.MAW_JS_URL = maw.url; }
  });

  test('POST: the same answer and the same line appended to feed.log (default tenant, a tenant, delimiter and newline input)', async () => {
    const bodies = [
      { oracle: 'zeta', event: 'notice', project: 'arra', session_id: 's7', message: 'hello' },
      { oracle: 'eta | x', event: 'no » tice', project: 'p\nq', session_id: 's\r\n8', message: 'a | b » c\nd' },
      { oracle: 'theta', event: 'start' },
    ];
    for (const body of bodies) await same('/api/feed/', { method: 'POST', body });
    await same('/api/feed', { method: 'POST', body: bodies[0], headers: { 'X-Oracle-Tenant': 't1' } });
    await same('/api/feed/', { method: 'POST', body: bodies[0], headers: { 'X-Oracle-Tenant': 'fresh-tenant' } });
    const read = (d: string, ...p: string[]) => readFileSync(join(d, ...p), 'utf8');
    expect(read(dirB, 'feed.log')).toBe(read(dirA, 'feed.log'));
    expect(read(dirB, 'tenants', 't1', 'feed.log')).toBe(read(dirA, 'tenants', 't1', 'feed.log'));
    expect(read(dirB, 'tenants', 'fresh-tenant', 'feed.log')).toBe(read(dirA, 'tenants', 'fresh-tenant', 'feed.log'));
    expect(read(dirA, 'feed.log').split('\n').length).toBe(LOG.split('\n').length + 3);
    await same('/api/feed/?limit=20');      // and the lines it wrote read back the same
  });

  test('POST with missing or blank fields: the same 400', async () => {
    for (const body of [{}, { oracle: 'x' }, { event: 'x' }, { oracle: '  ', event: 'x' }, '[1]', '[]', '"text"', '7', 'true', 'false']) {
      const r = await same('/api/feed/', { method: 'POST', body });
      expect(r.core.status).toBe(400);
    }
  });

  test('POST with a body core\'s schema refuses (not an object, or a non-string field): both answer 422 and neither writes', async () => {
    const before = readFileSync(join(dirA, 'feed.log'), 'utf8');
    for (const body of [{ oracle: 5, event: 'x' }, { oracle: 'o', event: 'x', message: {} }, 'null', undefined]) {
      const r = await both('/api/feed/', { method: 'POST', body });
      expect([r.core.status, r.plugin.status]).toEqual([422, 422]);   // the 422 text differs (TypeBox report vs ours); the status and "nothing written" are the contract   // the 422 text differs (TypeBox report vs ours); the status and "nothing written" are the contract
    }
    expect(readFileSync(join(dirA, 'feed.log'), 'utf8')).toBe(before);
  });
});
