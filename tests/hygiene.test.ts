// The rules every plugin repo keeps (arra-plugin-template): files within 250 lines, no HTML injection, no import of arra's own
// source, and a manifest that names only files that exist and handlers that index.ts exports.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.name === 'node_modules' || e.name.startsWith('.') ? [] : e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]);
const all = files(root).filter((f) => !f.includes('/tests/golden/'));
const text = (f: string) => readFileSync(f, 'utf8');

describe('files stay within 250 lines', () => {
  test.each(all.filter((f) => /\.(mjs|ts|md|json|ya?ml)$|justfile$/.test(f)).map((f) => [f.slice(root.length + 1), f]))('%s', (_n, f) => {
    expect(text(f as string).split('\n').length).toBeLessThanOrEqual(250);
  });
});

describe('no HTML injection, no core imports', () => {
  test('no page module writes markup', () => {
    for (const f of all.filter((x) => x.endsWith('.mjs'))) expect(text(f).replace(/\/\/.*$/gm, '')).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|\beval\(|new Function/);
  });

  test('no file outside tests/ imports arra\'s source (@/..., @tools/..., ../arra-oracle-v3)', () => {
    for (const f of all.filter((x) => /\.(ts|mjs)$/.test(x) && !x.includes('/tests/'))) expect(text(f).replace(/\/\/.*$/gm, '')).not.toMatch(/from\s+['"](@\/|@tools\/|@tests\/|[./]*\/?arra-oracle-v3)/);
  });
});

describe('plugin.json matches the files', () => {
  test('entry and every page module exist; the handler the route names is a named export of the entry', async () => {
    for (const f of [manifest.entry, ...manifest.pages.map((p: any) => p.mjs)]) expect(existsSync(join(root, f))).toBe(true);
    const mod = await import(join(root, manifest.entry));
    for (const r of manifest.apiRoutes) expect(typeof mod[r.handler]).toBe('function');
  });

  test('a plugin that asks the host for members also names the SDK that has them, and `provides` is left to be derived', () => {
    expect(manifest.host.needs.length).toBeGreaterThan(0);
    expect(manifest.sdk).toMatch(/^\^0\.2\.[1-9]/);
    expect('provides' in manifest).toBe(false);
  });
});
