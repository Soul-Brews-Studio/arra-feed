// Carried over from core's tests/http/feed/query-hardening.test.ts, run against the plugin handler.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createFeed } from '../fd-handlers.ts';
import { answer, call, fakeHost, fakeMaw, tmp } from './helpers.ts';

const root = tmp(), maw = fakeMaw();
const saved = { dir: process.env.ORACLE_DATA_DIR, maw: process.env.MAW_JS_URL };
beforeAll(() => { process.env.ORACLE_DATA_DIR = root; process.env.MAW_JS_URL = maw.url; });
afterAll(() => {
  maw.stop();
  for (const [k, v] of [['ORACLE_DATA_DIR', saved.dir], ['MAW_JS_URL', saved.maw]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

const { feed } = createFeed();
const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const tenantId = `feed-hardening-${stamp}`;
const headers = { 'X-Oracle-Tenant': tenantId };
const get = (path: string) => call(feed, path, { headers });
const post = (path: string, body: unknown) => call(feed, path, { method: 'POST', body, headers });
const postFeed = (oracle: string, message = oracle) => post('/api/feed', { oracle, event: 'notice', project: tenantId, session_id: oracle, message });

test('/api/feed bounds unsafe limits and preserves delimiter-heavy messages', async () => {
  const sharedOracle = `limit-${stamp}`;
  const delimiterOracle = `delimiter-${stamp}`;
  await postFeed(sharedOracle, 'one');
  await postFeed(sharedOracle, 'two');
  await postFeed(sharedOracle, 'three');
  await postFeed(delimiterOracle, 'message with | pipe and » marker');

  const invalid = await answer(await get(`/api/feed?limit=-5&oracle=${encodeURIComponent(sharedOracle)}`));
  const single = await answer(await get(`/api/feed?limit=1&oracle=${encodeURIComponent(sharedOracle)}`));
  const delimiter = await answer(await get(`/api/feed?oracle=${encodeURIComponent(delimiterOracle)}`));

  expect(invalid.status).toBe(200);
  expect(invalid.body.events).toHaveLength(3);
  expect(single.body.events).toHaveLength(1);
  expect(delimiter.body.events).toHaveLength(1);
  expect(delimiter.body.events[0]?.message).toBe('message with | pipe and » marker');
});

test('/api/feed rejects blank required fields and compacts line-injection input', async () => {
  const oracle = `newline-${stamp}`;
  const bad = await answer(await post('/api/feed', { oracle: '   ', event: 'notice' }));
  expect(bad.status).toBe(400);
  expect(bad.body).toEqual({ error: 'Missing required fields: oracle, event' });

  const created = await answer(await post('/api/feed', {
    oracle, event: 'notice | bad', project: 'project » marker', session_id: 's\n1', message: 'hello\nthere with | pipe and » marker',
  }));
  expect(created.status).toBe(200);

  const listed = await answer(await get(`/api/feed?oracle=${encodeURIComponent(oracle)}`));
  expect(listed.body.events[0]).toMatchObject({
    event: 'notice bad', project: 'project marker', session_id: 's 1', message: 'hello there with | pipe and » marker',
  });
});

test('the query is read from the URL when the loader hands none', async () => {
  const oracle = `url-${stamp}`;
  await postFeed(oracle);
  const r = await answer(await feed({ request: new Request(`http://local/api/feed/?oracle=${oracle}`, { headers }), host: fakeHost(tenantId) }));
  expect(r.body.events.map((e: any) => e.oracle)).toEqual([oracle]);
});
