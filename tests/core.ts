// Finds an arra checkout for the tests that run this plugin through core's real loader and host (SDK 0.2.1, host.auth):
// ARRA_CORE_DIR, else a sibling folder arra-oracle-v3. Without one those tests skip (a clone of this repo alone is fine).
// A checkout that still has core's own feed (src/routes/feed) can also record tests/golden/ again: RECORD_GOLDEN=1.
import { existsSync, cpSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = join(import.meta.dir, '..');
const candidates = [process.env.ARRA_CORE_DIR, join(root, '..', 'arra-oracle-v3')].filter(Boolean) as string[];
const hasHostAuth = (d: string) => existsSync(join(d, 'src/plugins/sdk/members.ts')) && readFileSync(join(d, 'src/plugins/sdk/members.ts'), 'utf8').includes('createHostAuth');
export const CORE = candidates.find((d) => existsSync(join(d, 'src/plugins/unified-loader.ts')) && hasHostAuth(d));
export const CORE_FEED = CORE && existsSync(join(CORE, 'src/routes/feed/routes.gen.ts')) ? CORE : undefined;
export const SKIP = !CORE;

/** The plugin as `just install` would copy it into <base>/feed (no tests, no .git). Returns <base>. */
export function installInto(base: string): string {
  const dest = join(base, 'feed');
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(root, dest, { recursive: true, filter: (src) => !/\/(\.git|node_modules|tests)(\/|$)/.test(src) });
  return base;
}
