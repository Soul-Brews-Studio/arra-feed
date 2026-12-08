// Parity: the plugin answers every request in tests/golden-cases.ts with the status and the body bytes core's own feed
// answered, and appends the same lines to feed.log. The answers are recorded in tests/golden/core-feed.json, so the proof
// outlives core's copy (removed in phase B). Re-record with RECORD_GOLDEN=1 against a checkout that still has src/routes/feed.
// The plugin runs through core's real loader, host and tenant wrapper (a checkout via ARRA_CORE_DIR); without one this skips.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CASES, LOG, MAW, NOW, type Case } from './golden-cases.ts';
import { CORE, CORE_FEED, SKIP, installInto } from './core.ts';
import { fakeMaw, tmp } from './helpers.ts';

const GOLDEN = join(import.meta.dir, 'golden', 'core-feed.json');
const LOGS = ['feed.log', 'tenants/t1/feed.log', 'tenants/fresh-tenant/feed.log'];
const RECORD = process.env.RECORD_GOLDEN === '1';
type Answer = { name: string; status: number; text: string };
type Handle = (r: Request) => Response | Promise<Response>;

describe.skipIf(SKIP || (RECORD && !CORE_FEED))('plugin feed vs core\'s recorded answers', () => {
  const dirA = tmp('feed-core-'), dirB = tmp('feed-plugin-'), maw = fakeMaw(MAW);
  const saved = { dir: process.env.ORACLE_DATA_DIR, maw: process.env.MAW_JS_URL, db: process.env.ORACLE_DB_PATH };
  let golden: { recordedFrom: string; cases: Answer[]; logs: Record<string, string> };
  let plugin: Handle, session: any, scoped: any;

  const seed = (d: string) => {
    mkdirSync(join(d, 'tenants', 't1'), { recursive: true });
    writeFileSync(join(d, 'feed.log'), LOG);
    writeFileSync(join(d, 'tenants', 't1', 'feed.log'), LOG.split('\n')[3] + '\n');
  };
  async function run(handle: Handle, dir: string, c: Case): Promise<Answer> {
    const headers: Record<string, string> = { 'content-type': 'application/json', ...(c.headers ?? {}) };
    for (const k of Object.keys(headers)) headers[k] = headers[k].replace('SESSION', session.generateSessionToken());
    if (c.remote) headers['x-arra-peer-ip'] = '8.8.8.8';
    const body = c.body === undefined ? undefined : typeof c.body === 'string' ? c.body : JSON.stringify(c.body);
    process.env.ORACLE_DATA_DIR = dir;
    if (c.mode === 'maw-down') process.env.MAW_JS_URL = 'http://localhost:1';
    if (c.mode === 'auth-on') scoped.setScopedSetting('auth_enabled', 'true');
    try {
      const res = await handle(new Request(`http://local${c.path}`, { method: c.method ?? 'GET', headers, body }));
      return { name: c.name, status: res.status, text: await res.text() };
    } finally {
      process.env.ORACLE_DATA_DIR = dirA; process.env.MAW_JS_URL = maw.url;
      if (c.mode === 'auth-on') scoped.setScopedSetting('auth_enabled', null);
    }
  }

  beforeAll(async () => {
    process.env.ORACLE_DATA_DIR = dirA; process.env.MAW_JS_URL = maw.url; process.env.ORACLE_DB_PATH = join(dirA, 'oracle.db');
    seed(dirA); seed(dirB);
    const { createTenantFetch } = await import(join(CORE!, 'src/middleware/tenant.ts'));
    session = await import(join(CORE!, 'src/routes/auth/session.ts'));
    scoped = await import(join(CORE!, 'src/db/scoped-settings.ts'));
    const { loadUnifiedPlugins } = await import(join(CORE!, 'src/plugins/unified-loader.ts'));
    const { createUnifiedPluginRouteMount, createUnifiedRuntimeRef } = await import(join(CORE!, 'src/plugins/runtime-routes.ts'));
    const { Elysia } = await import(join(CORE!, 'node_modules/elysia'));
    const warnings: string[] = [];
    const runtime = await loadUnifiedPlugins({ dirs: [installInto(tmp())], warn: (m: string) => warnings.push(m) });
    expect(warnings).toEqual([]);
    const app = new Elysia().use(createUnifiedPluginRouteMount(createUnifiedRuntimeRef(runtime)));
    plugin = createTenantFetch((r: Request) => app.handle(r));
    setSystemTime(NOW);
    if (RECORD) {
      const core = (await import(join(CORE_FEED!, 'src/routes/feed/index.ts'))).feedRoutes;   // index.ts holds the session check; routes.gen.ts alone does not
      const fromCore = createTenantFetch((r: Request) => core.handle(r));
      const cases: Answer[] = [];
      for (const c of CASES) cases.push(await run(fromCore, dirA, c));
      const logs = Object.fromEntries(LOGS.map((f) => [f, readFileSync(join(dirA, f), 'utf8')]));
      const sha = Bun.spawnSync(['git', '-C', CORE_FEED!, 'log', '-1', '--format=%h', '--', 'src/routes/feed']).stdout.toString().trim();
      writeFileSync(GOLDEN, JSON.stringify({ recordedFrom: `arra-oracle-v3 ${sha}: src/routes/feed`, cases, logs }, null, 0).replace(/\{"name"/g, '\n{"name"').replace(/"logs"/, '\n"logs"') + '\n');
      seed(dirA);
    }
    golden = JSON.parse(readFileSync(GOLDEN, 'utf8'));
  });
  afterAll(() => {
    setSystemTime(); maw.stop();
    for (const [k, v] of [['ORACLE_DATA_DIR', saved.dir], ['MAW_JS_URL', saved.maw], ['ORACLE_DB_PATH', saved.db]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });

  CASES.forEach((c, i) => test(c.name, async () => {
    const want = golden.cases[i], got = await run(plugin, dirB, c);
    expect(want.name).toBe(c.name);
    expect(got.status).toBe(c.pluginStatus ?? want.status);
    if (!c.statusOnly) expect(got.text).toBe(want.text);
  }));

  test('feed.log of the default tenant, t1 and a fresh tenant hold the same lines core wrote', () => {
    for (const f of LOGS) expect(readFileSync(join(dirB, f), 'utf8')).toBe(golden.logs[f]);
    expect(golden.logs['feed.log'].split('\n').length).toBe(LOG.split('\n').length + 4);   // three POSTs, and the one made with a session
  });

  test('the recording is real answers, not empty ones: lists with local and maw-js events, 400, 401 and 422', () => {
    const by = (name: string) => golden.cases.find((c) => c.name === name)!;
    const first = JSON.parse(by('GET limit=10').text);
    expect(first.events.map((e: any) => e.source).sort()).toEqual(expect.arrayContaining(['local', 'maw-js']));
    expect(first.active_oracles.length).toBeGreaterThan(0);
    expect(by('GET bad tenant header').status).toBe(400);
    expect(by('POST 400 variant 1').status).toBe(400);
    expect(by('POST 422 variant 1').status).toBe(422);
    expect(by('auth on, remote caller: GET is 401')).toMatchObject({ status: 401, text: '{"error":"Unauthorized","requiresAuth":true}' });
    expect(by('auth on, remote caller with a session: GET is 200').status).toBe(200);
  });
});
