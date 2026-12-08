// The requests that tests/golden/core-feed.json records from core's own feed (RECORD_GOLDEN=1, needs a checkout that still has
// src/routes/feed) and that tests/parity.test.ts replays against this plugin. Order matters: the POSTs change feed.log.
export const NOW = new Date('2026-12-08T04:30:00Z');
export const LOG = [
  '2026-12-08 04:29:00 | default | alpha | m5 | notice | arra | s1 » fresh, so active',
  '2026-12-08 04:10:00 | default | beta | m5 | start | arra | s2 » older',
  '2026-12-07 20:00:00 | default | alpha | m5 | stop | arra | s1 » yesterday | with a pipe',
  '2026-12-08 04:28:00 | t1 | gamma | white | notice | arra | s3 » tenant one',
  '2026-06-01 10:00:00 | legacy-oracle | host | notice | proj | s9 » old six-field line',
  'not a feed line at all',
].join('\n') + '\n';
export const MAW = [
  { timestamp: '2026-12-08 04:29:30', oracle: 'delta', host: 'maw', event: 'ping', project: 'm', sessionId: 'm1', message: 'from maw-js' },
  { ts: '2026-12-08T04:20:00Z', tenant_id: 't1', oracle: 'epsilon', event: 'ping', message: 'maw tenant one' },
  { oracle: '', event: 'dropped' },
];

export interface Case {
  name: string; path: string; method?: string; headers?: Record<string, string>; body?: unknown;
  /** 'maw-down' points MAW_JS_URL at a closed port; 'auth-on' switches the session check on for the call */
  mode?: 'maw-down' | 'auth-on';
  /** 'SESSION' in a header value is replaced by a valid session cookie; 'remote' makes the caller a public address */
  remote?: boolean;
  /** compare the status only: the text differs on purpose (core's TypeBox report vs the plugin's own sentence) */
  statusOnly?: boolean;
  /** the one deliberate difference: the plugin answers this status where core answered another (see the case) */
  pluginStatus?: number;
}
const post = (name: string, body: unknown, extra: Partial<Case> = {}): Case => ({ name, path: '/api/feed/', method: 'POST', body, ...extra });
const bodies = [
  { oracle: 'zeta', event: 'notice', project: 'arra', session_id: 's7', message: 'hello' },
  { oracle: 'eta | x', event: 'no » tice', project: 'p\nq', session_id: 's\r\n8', message: 'a | b » c\nd' },
  { oracle: 'theta', event: 'start' },
];
const AUTH = { mode: 'auth-on', remote: true } as const;

export const CASES: Case[] = [
  { name: 'GET limit=10', path: '/api/feed/?limit=10' },
  { name: 'GET without the slash', path: '/api/feed' },
  { name: 'GET slash, no query', path: '/api/feed/' },
  { name: 'GET oracle filter', path: '/api/feed/?oracle=alpha' },
  { name: 'GET event filter and limit', path: '/api/feed/?event=notice&limit=2' },
  { name: 'GET since', path: '/api/feed/?since=2026-12-08%2004:20:00' },
  { name: 'GET limit=-5', path: '/api/feed/?limit=-5' },
  { name: 'GET limit=999', path: '/api/feed/?limit=999' },
  { name: 'GET limit=3abc', path: '/api/feed/?limit=3abc' },
  { name: 'GET nobody', path: '/api/feed/?oracle=nobody' },
  { name: 'GET tenant t1', path: '/api/feed/', headers: { 'X-Oracle-Tenant': 't1' } },
  { name: 'GET tenant never seen', path: '/api/feed/', headers: { 'X-Oracle-Tenant': 'never-seen' } },
  { name: 'GET bad tenant header', path: '/api/feed/', headers: { 'X-Oracle-Tenant': '../x' } },
  { name: 'GET conflicting tenant headers', path: '/api/feed/', headers: { 'X-Oracle-Tenant': 'a', 'X-Tenant-ID': 'b' } },
  { name: 'GET maw-js down', path: '/api/feed/?limit=10', mode: 'maw-down' },
  ...bodies.map((b, i) => post(`POST body ${i + 1}`, b)),
  post('POST tenant t1, no slash', bodies[0], { path: '/api/feed', headers: { 'X-Oracle-Tenant': 't1' } }),
  post('POST fresh tenant', bodies[0], { headers: { 'X-Oracle-Tenant': 'fresh-tenant' } }),
  { name: 'GET after the POSTs', path: '/api/feed/?limit=20' },
  ...[{}, { oracle: 'x' }, { event: 'x' }, { oracle: '  ', event: 'x' }, '[1]', '[]', '"text"', '7', 'true', 'false']
    .map((b, i) => post(`POST 400 variant ${i + 1}`, b)),
  ...[{ oracle: 5, event: 'x' }, { oracle: 'o', event: 'x', message: {} }, 'null', undefined]
    .map((b, i) => post(`POST 422 variant ${i + 1}`, b, { statusOnly: true })),
  { name: 'auth on, remote caller: GET is 401', path: '/api/feed/', ...AUTH },
  post('auth on, remote caller: POST is 401', bodies[0], AUTH),
  // core validates the body before its session check (422 to a stranger); the plugin checks the session first (401): it says less to a stranger
  post('auth on, remote caller: POST with a bad body', { oracle: 5 }, { ...AUTH, statusOnly: true, pluginStatus: 401 }),
  { name: 'auth on, remote caller with a session: GET is 200', path: '/api/feed/?limit=2', headers: { cookie: 'oracle_session=SESSION' }, ...AUTH },
  post('auth on, remote caller with a session: POST is 200', bodies[2], { ...AUTH, headers: { cookie: 'oracle_session=SESSION' } }),
  { name: 'auth on, local caller (bypass): GET is 200', path: '/api/feed/?limit=2', mode: 'auth-on' },
  { name: 'auth on, tenant caller, no session: 401 comes after the tenant check', path: '/api/feed/', headers: { 'X-Oracle-Tenant': 't1' }, ...AUTH },
];
