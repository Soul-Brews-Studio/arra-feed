// Finds an arra checkout for the tests that compare this plugin with core's own feed and run it through core's real
// loader: ARRA_CORE_DIR, else a sibling folder arra-oracle-v3. Without one those tests skip (a clone of this repo alone is fine).
import { existsSync, cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = join(import.meta.dir, '..');
const candidates = [process.env.ARRA_CORE_DIR, join(root, '..', 'arra-oracle-v3')].filter(Boolean) as string[];
export const CORE = candidates.find((d) => existsSync(join(d, 'src/routes/feed/routes.gen.ts')));
export const SKIP = !CORE;

/** The plugin as `just install` would copy it into <base>/feed (no tests, no .git). Returns <base>. */
export function installInto(base: string): string {
  const dest = join(base, 'feed');
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(root, dest, { recursive: true, filter: (src) => !/\/(\.git|node_modules|tests)(\/|$)/.test(src) });
  return base;
}
