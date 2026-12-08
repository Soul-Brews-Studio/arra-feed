// What arra's real loader (src/plugins/unified-loader.ts) does with this plugin: it loads without a warning, the route
// answers GET and POST at /api/feed/ and at /api/feed, and a failure is not an HTML or a 500 page.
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
});

describe.skipIf(SKIP)('inside arra\'s loader', () => {
  const saved = { dir: process.env.ORACLE_DATA_DIR, maw: process.env.MAW_JS_URL };
  const maw = fakeMaw(), warnings: string[] = [], data = tmp();
  let app: { handle: (r: Request) => Promise<Response> }, runtime: any;
  beforeAll(async () => {
    process.env.ORACLE_DATA_DIR = data; process.env.MAW_JS_URL = maw.url;
    const { loadUnifiedPlugins } = await import(join(CORE!, 'src/plugins/unified-loader.ts'));
    const { createUnifiedPluginRouteMount, createUnifiedRuntimeRef } = await import(join(CORE!, 'src/plugins/runtime-routes.ts'));
    const { Elysia } = await import(join(CORE!, 'node_modules/elysia'));
    runtime = await loadUnifiedPlugins({ dirs: [installInto(tmp())], warn: (m: string) => warnings.push(m) });
    app = new Elysia().use(createUnifiedPluginRouteMount(createUnifiedRuntimeRef(runtime)));
  });
  afterAll(() => {
    maw.stop();
    for (const [k, v] of [['ORACLE_DATA_DIR', saved.dir], ['MAW_JS_URL', saved.maw]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });
  const hit = (path: string, init?: RequestInit) => app.handle(new Request(`http://local${path}`, init));
  const postJson = (path: string, body: unknown) => hit(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  test('loads with no warning and is registered as feed with its route and menu entry', () => {
    expect(warnings).toEqual([]);
    expect(runtime.pluginCount).toBe(1);
    expect(runtime.pluginStatuses()).toEqual([{ name: 'feed', status: 'ok' }]);
    expect(runtime.menu.map((m: any) => `${m.plugin}:${m.label}:${m.path}`)).toEqual(['feed:Feed:/map?view=feed']);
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
});
