// What arra's real loader (src/plugins/unified-loader.ts), host (ctx.host) and tenant wrapper do with this plugin: it loads without a
// warning, asks the host for exactly auth and tenant, the route answers GET and POST at /api/feed/ and at /api/feed, the tenant
// header rules and the session check are core's, and a failure is not an HTML or a 500 page.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as plugin from '../index.ts';
import { CORE, SKIP, installInto } from './core.ts';
import { fakeMaw, tmp } from './helpers.ts';

const manifest = JSON.parse(readFileSync(join(import.meta.dir, '..', 'plugin.json'), 'utf8'));

describe('plugin.json against index.ts', () => {
  test('the handler the route names is an exported function; one route, GET and POST, with the trailing slash', () => {
    expect(manifest.apiRoutes).toEqual([{ path: '/api/feed/', methods: ['GET', 'POST'], handler: 'feed' }]);
    expect(typeof (plugin as any).feed).toBe('function');
    expect(manifest.name).toBe('feed');
  });

  test('it asks the host for the session check and the tenant, and for an SDK that has them', () => {
    expect(manifest.host).toEqual({ needs: ['auth', 'tenant'] });
    expect(manifest.sdk).toBe('^0.2.1');
    expect(manifest.pages).toEqual([{ path: '/feed', mjs: 'feed.mjs', kind: 'dom' }]);
  });
});

describe.skipIf(SKIP)('inside arra\'s loader', () => {
  const saved = { dir: process.env.ORACLE_DATA_DIR, maw: process.env.MAW_JS_URL, db: process.env.ORACLE_DB_PATH };
  const maw = fakeMaw(), warnings: string[] = [], data = tmp();
  let app: (r: Request) => Response | Promise<Response>, runtime: any, scoped: any;
  beforeAll(async () => {
    process.env.ORACLE_DATA_DIR = data; process.env.MAW_JS_URL = maw.url; process.env.ORACLE_DB_PATH = join(data, 'oracle.db');
    const { loadUnifiedPlugins } = await import(join(CORE!, 'src/plugins/unified-loader.ts'));
    const { createUnifiedPluginRouteMount, createUnifiedRuntimeRef } = await import(join(CORE!, 'src/plugins/runtime-routes.ts'));
    const { createTenantFetch } = await import(join(CORE!, 'src/middleware/tenant.ts'));
    const { Elysia } = await import(join(CORE!, 'node_modules/elysia'));
    scoped = await import(join(CORE!, 'src/db/scoped-settings.ts'));
    runtime = await loadUnifiedPlugins({ dirs: [installInto(tmp())], warn: (m: string) => warnings.push(m) });
    const elysia = new Elysia().use(createUnifiedPluginRouteMount(createUnifiedRuntimeRef(runtime)));
    app = createTenantFetch((r: Request) => elysia.handle(r));   // the server wraps every request like this
  });
  afterAll(() => {
    maw.stop();
    for (const [k, v] of [['ORACLE_DATA_DIR', saved.dir], ['MAW_JS_URL', saved.maw], ['ORACLE_DB_PATH', saved.db], ['ORACLE_TENANT_TOKENS', undefined], ['ORACLE_TENANT_API_KEYS', undefined]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });
  const hit = (path: string, init?: RequestInit) => app(new Request(`http://local${path}`, init));
  const postJson = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    hit(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  test('loads with no warning and is registered as feed with its route and menu entry', () => {
    expect(warnings).toEqual([]);
    expect(runtime.pluginCount).toBe(1);
    expect(runtime.pluginStatuses()).toEqual([{ name: 'feed', status: 'ok' }]);
    expect(runtime.menu.map((m: any) => `${m.plugin}:${m.label}:${m.path}`)).toEqual(['feed:Feed:/feed']);
  });

  test('POST then GET at /api/feed/ and at /api/feed (no slash): the same route, the same events', async () => {
    const created = await postJson('/api/feed/', { oracle: 'loader-o', event: 'notice', message: 'via the loader' });
    expect(created.status).toBe(200);
    expect(Object.keys(await created.json() as object)).toEqual(['success', 'timestamp', 'tenant_id']);
    const withSlash = await (await hit('/api/feed/?oracle=loader-o')).json() as any;
    const bare = await (await hit('/api/feed?oracle=loader-o')).json() as any;
    expect(withSlash.events).toHaveLength(1);
    expect(withSlash.events[0]).toMatchObject({ oracle: 'loader-o', message: 'via the loader', tenant_id: 'default', source: 'local' });
    expect(bare).toEqual(withSlash);
  });

  test('a 400 keeps its status and body through the loader, and other methods are 405', async () => {
    const bad = await postJson('/api/feed/', { event: 'notice' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Missing required fields: oracle, event' });
    expect((await hit('/api/feed/', { method: 'DELETE' })).status).toBe(405);
  });

  test('tenant rules are core\'s: 400 texts for a bad, conflicting or unauthorized tenant, a key that names the tenant', async () => {
    const as = (tenant: string, extra: Record<string, string> = {}) => ({ 'X-Oracle-Tenant': tenant, ...extra });
    const err = async (res: Response) => ({ status: res.status, body: await res.json() });
    expect(await err(await hit('/api/feed/', { headers: as('../x') }))).toEqual({ status: 400, body: { success: false, error: 'invalid tenant id' } });
    expect((await err(await hit('/api/feed/', { headers: as('a', { 'X-Tenant-ID': 'b' }) }))).body.error).toBe('conflicting tenant headers');
    process.env.ORACLE_TENANT_TOKENS = 'locked=s3cret';
    expect((await err(await hit('/api/feed/', { headers: as('locked') }))).body.error).toBe('tenant token required');
    expect((await err(await hit('/api/feed/', { headers: as('locked', { 'X-Oracle-Tenant-Token': 'nope' }) }))).body.error).toBe('invalid tenant token');
    expect((await hit('/api/feed/', { headers: as('locked', { 'X-Oracle-Tenant-Token': 's3cret' }) })).status).toBe(200);
    delete process.env.ORACLE_TENANT_TOKENS;
    process.env.ORACLE_TENANT_API_KEYS = 'keyed=k-123';
    const viaKey = await postJson('/api/feed/', { oracle: 'k', event: 'e' }, { 'X-API-Key': 'k-123' });
    expect((await viaKey.json() as any).tenant_id).toBe('keyed');
    delete process.env.ORACLE_TENANT_API_KEYS;
  });

  test('with auth on, a stranger gets core\'s 401 body from host.auth, on GET and POST, and the handler writes nothing', async () => {
    scoped.setScopedSetting('auth_enabled', 'true');
    try {
      const stranger = { 'x-arra-peer-ip': '8.8.8.8' };
      const get = await hit('/api/feed/', { headers: stranger });
      expect([get.status, await get.json()]).toEqual([401, { error: 'Unauthorized', requiresAuth: true }]);
      const post = await postJson('/api/feed/', { oracle: 'stranger', event: 'e' }, stranger);
      expect([post.status, await post.json()]).toEqual([401, { error: 'Unauthorized', requiresAuth: true }]);
    } finally { scoped.setScopedSetting('auth_enabled', null); }
    expect((await (await hit('/api/feed/?oracle=stranger')).json() as any).events).toEqual([]);
  });
});
