// Carried over from core's tests/http/feed/tenant-isolation.test.ts (the feed test; its dashboard test is not feed's), plus
// the 401 gate. The tenant header rules (400 texts, tokens, API keys) belong to core's tenant wrapper: tests/loader-contract.test.ts
// and tests/parity.test.ts run them through the real one.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFeed } from '../fd-handlers.ts';
import { answer, call, fakeHost, fakeMaw, tmp } from './helpers.ts';

const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const tenantA = `tenant-feed-a-${stamp}`, tenantB = `tenant-feed-b-${stamp}`;
const root = tmp();
const maw = fakeMaw([
  { timestamp: '2026-06-17 09:00:00', tenant_id: tenantA, oracle: `remote-a-${stamp}`, host: 'maw', event: 'ping', project: 'a', sessionId: 'ra', message: 'remote a' },
  { timestamp: '2026-06-17 09:00:01', tenant_id: tenantB, oracle: `remote-b-${stamp}`, host: 'maw', event: 'ping', project: 'b', sessionId: 'rb', message: 'remote b' },
  { timestamp: '2026-06-17 09:00:02', oracle: `remote-global-${stamp}`, host: 'maw', event: 'ping', project: 'global', sessionId: 'rg', message: 'remote global' },
]);
const saved = { dir: process.env.ORACLE_DATA_DIR, maw: process.env.MAW_JS_URL };
const restore = (k: string, v?: string) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
beforeAll(() => { process.env.ORACLE_DATA_DIR = root; process.env.MAW_JS_URL = maw.url; });
afterAll(() => {
  maw.stop();
  restore('ORACLE_DATA_DIR', saved.dir); restore('MAW_JS_URL', saved.maw);
});
const { feed } = createFeed();
const as = (tenant: string) => ({ 'X-Oracle-Tenant': tenant });
const postFeed = (tenant: string, oracle: string) => call(feed, '/api/feed', { method: 'POST', headers: as(tenant), body: { oracle, event: 'notice', project: tenant, session_id: oracle, message: `msg ${oracle}` } });

test('/api/feed stores and lists only selected tenant feed events', async () => {
  const localA = `local-a-${stamp}`, localB = `local-b-${stamp}`;
  expect((await answer(await postFeed(tenantA, localA))).status).toBe(200);
  expect((await answer(await postFeed(tenantB, localB))).status).toBe(200);

  const res = await answer(await call(feed, '/api/feed?limit=20', { headers: as(tenantA) }));
  const oracles = res.body.events.map((e: any) => e.oracle);
  expect(res.status).toBe(200);
  expect(oracles).toContain(localA);
  expect(oracles).toContain(`remote-a-${stamp}`);
  expect(oracles).not.toContain(localB);
  expect(oracles).not.toContain(`remote-b-${stamp}`);
  expect(oracles).not.toContain(`remote-global-${stamp}`);
  expect(res.body.events.every((e: any) => e.tenant_id === tenantA)).toBe(true);
  expect(maw.seen).toContain(tenantA);
  expect(maw.urls.every((u) => u === '/api/feed?limit=100')).toBe(true);   // always the newest 100 of maw-js, whatever the caller's limit
});

test('a tenant writes under tenants/<id>/feed.log; no tenant writes feed.log with tenant "default"', async () => {
  expect(existsSync(join(root, 'tenants', tenantA, 'feed.log'))).toBe(true);
  const r = await answer(await call(feed, '/api/feed', { method: 'POST', body: { oracle: `plain-${stamp}`, event: 'notice' } }));
  expect(r.body).toMatchObject({ success: true, tenant_id: 'default' });
  expect(readFileSync(join(root, 'feed.log'), 'utf8')).toContain(` | default | plain-${stamp} | `);
});

test('a caller host.auth refuses gets 401 { error: "Unauthorized", requiresAuth: true } on GET and POST, and nothing is written', async () => {
  const before = readFileSync(join(root, 'feed.log'), 'utf8');
  for (const method of ['GET', 'POST']) {
    const r = await answer(await call(feed, '/api/feed/', { method, authorized: false, body: method === 'POST' ? { oracle: 'o', event: 'e' } : undefined }));
    expect(r).toMatchObject({ status: 401, body: { error: 'Unauthorized', requiresAuth: true } });
  }
  expect(readFileSync(join(root, 'feed.log'), 'utf8')).toBe(before);
});

test('a host without auth or tenant (plugin.json host.needs missing) fails closed with a sentence, never serves the feed open', async () => {
  const request = new Request('http://local/api/feed/');
  for (const host of [undefined, { tenant: fakeHost().tenant }, { auth: fakeHost().auth }]) {
    const r = await answer(await feed({ request, host }));
    expect(r.status).toBe(500);
    expect(r.body.error).toContain('host.auth and host.tenant');
  }
});

test('a body that is not an object of strings is refused with 422 and writes nothing', async () => {
  const before = readFileSync(join(root, 'feed.log'), 'utf8');
  for (const body of [undefined, null, { oracle: 5, event: 'e' }, { oracle: 'o', event: 'e', message: {} }]) {
    const r = await answer(await call(feed, '/api/feed', { method: 'POST', body }));
    expect(r.status).toBe(422);
  }
  expect(readFileSync(join(root, 'feed.log'), 'utf8')).toBe(before);
});
