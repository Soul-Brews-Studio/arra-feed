// Carried over from core's tests/http/feed/tenant-isolation.test.ts (the feed test; its dashboard test is not feed's), plus
// the tenant header rules and the 401 gate.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFeed } from '../fd-handlers.ts';
import { answer, call, fakeMaw, tmp } from './helpers.ts';

const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const tenantA = `tenant-feed-a-${stamp}`, tenantB = `tenant-feed-b-${stamp}`;
const root = tmp();
const maw = fakeMaw([
  { timestamp: '2026-06-17 09:00:00', tenant_id: tenantA, oracle: `remote-a-${stamp}`, host: 'maw', event: 'ping', project: 'a', sessionId: 'ra', message: 'remote a' },
  { timestamp: '2026-06-17 09:00:01', tenant_id: tenantB, oracle: `remote-b-${stamp}`, host: 'maw', event: 'ping', project: 'b', sessionId: 'rb', message: 'remote b' },
  { timestamp: '2026-06-17 09:00:02', oracle: `remote-global-${stamp}`, host: 'maw', event: 'ping', project: 'global', sessionId: 'rg', message: 'remote global' },
]);
const saved = { dir: process.env.ORACLE_DATA_DIR, maw: process.env.MAW_JS_URL, keys: process.env.ORACLE_TENANT_API_KEYS, tok: process.env.ORACLE_TENANT_TOKENS };
const restore = (k: string, v?: string) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
beforeAll(() => { process.env.ORACLE_DATA_DIR = root; process.env.MAW_JS_URL = maw.url; });
afterAll(() => {
  maw.stop();
  restore('ORACLE_DATA_DIR', saved.dir); restore('MAW_JS_URL', saved.maw);
  restore('ORACLE_TENANT_API_KEYS', saved.keys); restore('ORACLE_TENANT_TOKENS', saved.tok);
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

test('tenant header rules answer 400 with core\'s text: invalid, conflicting, and a token that is required', async () => {
  const bad = await answer(await call(feed, '/api/feed', { headers: { 'X-Oracle-Tenant': '../x' } }));
  expect(bad).toMatchObject({ status: 400, body: { success: false, error: 'invalid tenant id' } });
  const clash = await answer(await call(feed, '/api/feed', { headers: { 'X-Oracle-Tenant': 'a', 'X-Tenant-ID': 'b' } }));
  expect(clash.body.error).toBe('conflicting tenant headers');
  process.env.ORACLE_TENANT_TOKENS = 'locked=s3cret';
  const need = await answer(await call(feed, '/api/feed', { headers: as('locked') }));
  expect(need.body.error).toBe('tenant token required');
  const wrong = await answer(await call(feed, '/api/feed', { headers: { ...as('locked'), 'X-Oracle-Tenant-Token': 'nope' } }));
  expect(wrong.body.error).toBe('invalid tenant token');
  const ok = await answer(await call(feed, '/api/feed', { headers: { ...as('locked'), 'X-Oracle-Tenant-Token': 's3cret' } }));
  expect(ok.status).toBe(200);
  delete process.env.ORACLE_TENANT_TOKENS;
  process.env.ORACLE_TENANT_API_KEYS = `keyed=k-${stamp}`;
  const viaKey = await answer(await call(feed, '/api/feed', { method: 'POST', headers: { 'X-API-Key': `k-${stamp}` }, body: { oracle: 'k', event: 'e' } }));
  expect(viaKey.body.tenant_id).toBe('keyed');
});

test('a caller the host does not authorize gets 401 { error: "Unauthorized", requiresAuth: true } on GET and POST', async () => {
  const closed = createFeed({ authorize: () => false }).feed;
  for (const method of ['GET', 'POST']) {
    const r = await answer(await call(closed, '/api/feed/', { method, body: method === 'POST' ? { oracle: 'o', event: 'e' } : undefined }));
    expect(r).toMatchObject({ status: 401, body: { error: 'Unauthorized', requiresAuth: true } });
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
