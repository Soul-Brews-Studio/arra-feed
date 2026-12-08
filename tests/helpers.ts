// A throwaway data folder and a stand-in for maw-js, so no test touches the real feed.log or a real maw-js.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const roots: string[] = [];
process.on('exit', () => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });
export const tmp = (prefix = 'arra-feed-test-') => { const d = mkdtempSync(join(tmpdir(), prefix)); roots.push(d); return d; };

/** A maw-js that answers GET /api/feed with `events` and remembers the tenant header and the path of every call. */
export function fakeMaw(events: unknown[] = []) {
  const seen: string[] = [], urls: string[] = [];
  const server = Bun.serve({ port: 0, fetch(req) { urls.push(new URL(req.url).pathname + new URL(req.url).search); seen.push(req.headers.get('X-Oracle-Tenant') ?? 'none'); return Response.json({ events }); } });
  return { seen, urls, url: String(server.url).replace(/\/$/, ''), stop: () => server.stop(true) };
}

/** A request the way the loader hands it to a handler: ctx = { request, query, body }. */
export function call(fn: (c: any) => any, path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const url = new URL(`http://local${path}`);
  const request = new Request(url.href, {
    method: init.method ?? 'GET',
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return fn({ source: 'api', plugin: 'feed', request, query: Object.fromEntries(url.searchParams), body: init.body, config: {} });
}

/** Status and parsed body of whatever a handler returned (an object is the loader's 200). */
export async function answer(r: unknown): Promise<{ status: number; body: any; text: string }> {
  if (r instanceof Response) { const text = await r.text(); return { status: r.status, body: JSON.parse(text), text }; }
  return { status: 200, body: r, text: JSON.stringify(r) };
}
