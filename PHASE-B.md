# PHASE-B: take the feed out of core (after wave 0 lands: #3132 tables, #3133 host API, #3134 pages)

Line numbers are arra at `afadb45b` (branch `feat/split-feed-3139`). Phase A built this plugin and left core as it was.
Do the steps in order; each box is one change.

## 0. Blockers before core drops its feed

- [ ] **Auth gate (#3133).** Core answers `401 { error: 'Unauthorized', requiresAuth: true }` on GET and POST when auth is on and the caller has no session (`src/routes/feed/index.ts:8-14`, check = `src/routes/auth/session.ts` `isAuthenticated`). The plugin cannot read the session. In `index.ts` pass the host's check: `createFeed({ authorize: (c) => ctx.host.auth.isAuthenticated(c.request) })` (`fd-handlers.ts` `Options.authorize`; the 401 body is already built and tested in `tests/tenant.test.ts`). Do not remove core's feed until this is wired: without it an installed plugin serves the feed to anyone.
- [ ] **Tenant (#3133).** `fd-tenant.ts` is a port of `src/middleware/tenant.ts:7-130,157-165`. If the host hands a resolved tenant id and `tenantDataPath`, delete `fd-tenant.ts` and read them from `ctx.host`; keep the two data-dir rules (`ORACLE_DATA_DIR`, tenant path `tenants/<id>/feed.log`). Re-run `tests/parity.test.ts` after.
- [ ] **Data dir (#3133).** `dataDir()` in `fd-tenant.ts` re-reads `ORACLE_DATA_DIR`/`~/.arra-oracle-v2` as `src/config.ts:57,75` does; use the host's data dir when it exists.
- [ ] **Trailing slash.** `tests/loader-contract.test.ts` already proves `GET`/`POST` on `/api/feed/` and `/api/feed` both reach the plugin when no core route matches. Once core's route is gone that is the only route: keep that test, and run it against the wave 0 loader (`timeoutMs`, host API) before merging.
- [ ] **Handler timeout.** maw-js is given 2 s; the loader default is 5 s (`src/plugins/unified-loader.ts` `DEFAULT_TIMEOUT_MS`). Pulse polls every 3 s (`frontend/src/pages/Pulse.tsx:427`), so with maw-js down each poll takes 2 s: same as today. No change needed unless wave 0 lowers the default.

## 1. Plugin changes

- [ ] `plugin.json`: page `path` `/map?view=feed` to `/feed`, menu `path` to `/feed` once #3134 mounts pages outside /map (core's menu row is `src/catalog/builtin.ts:92`). Check `section`/`hidden` are read (the loader's menu type has `group: 'hidden'`, `src/plugins/unified-manifest.ts:48`); `tests/loader-contract.test.ts` asserts the menu entry.
- [ ] Bump `version` if the manifest changes; add the entry to the plugin index and install from it on a scratch server: `GET /api/plugins` lists `feed`.
- [ ] Re-run `just test` with `ARRA_CORE_DIR` pointing at the wave 0 checkout. Parity must stay byte for byte until step 2 removes core's side; then keep the file but make `parity.test.ts` compare against `git show <sha>:src/routes/feed/...` output recorded in `tests/fixtures/` (record the 6 GET and 3 POST answers first, while core still has them).

## 2. Core removals (one PR in arra)

| what | where |
|---|---|
| routes folder | `src/routes/feed/` (5 files, 174 lines): `feed-list.ts`, `feed-create.ts`, `index.ts`, `model.ts`, `routes.gen.ts` |
| event parser | `src/feed/events.ts` (134 lines; plugin copy is `fd-events.ts`, unchanged) |
| extension | `src/extensions/feed/` (`extension.ts`, `routes.ts`, 8 lines); `src/extensions/routes.ts:12` (import) and `:36` (`'feed': feedRoutes`); `src/extensions/index.ts:5` (import) and `:32` (`feed,` in `BUILTIN_EXTENSIONS`) |
| page | `frontend/src/pages/Feed.tsx` (26 lines); `frontend/src/plugins/pages.tsx:3` (import) and `:26` (route row) |
| catalog | `src/catalog/builtin.ts:89-92` (comment line 89 mentions Feed and Schedule: keep it for Schedule) |
| constants | `FEED_LOG_FILE` `src/const.ts:9`, `FEED_LOG` `src/config.ts:75` (nothing else reads them; `rg FEED_LOG src` first) |
| openapi tag | `src/openapi/index.ts:14` (`feed: 'Local and remote event feed.'`) |
| gen table | run `bun scripts/gen-routes.ts`; `src/routes/feed/routes.gen.ts` goes with the folder |

Stays in core: `activity_log` (`src/db/logistics-schema.ts:33`, unused, not feed's), the tenant helpers, the auth session check, the CORS entries (`src/middleware/cors.ts:18`, `src/middleware/api-version.ts:12`), `frontend/src/api/oracle.ts:279-306` (`getFeed`, used by Pulse), `frontend/src/components/SidebarLayout.tsx:45` (label only), `src/menu/frontend.ts:5` (static row, studio `feed.buildwithoracle.com`), `scripts/nav-map.ts:21` (`/feed` stays off the bar).

## 3. Tests to move or change in arra

- [ ] Delete (moved here): `tests/http/feed/query-hardening.test.ts` -> `tests/hardening.test.ts`, `tests/http/feed/tenant-isolation.test.ts` (feed test only; its dashboard test is not feed's and stays: move it to `tests/http/dashboard/` first) -> `tests/tenant.test.ts`, `tests/unit/feed/events.test.ts` -> `tests/events.test.ts`.
- [ ] `tests/http/errors/route-cluster-error-paths.test.ts:5` (import `feedCreateRoute`) and `:63` (the feed row, 400 `Missing required fields: oracle, event`): remove; the same status and text are asserted in `tests/hardening.test.ts` and `tests/parity.test.ts`.
- [ ] `tests/integration/http-contract/clusters.test.ts:32`: remove the `feed` cluster row.
- [ ] `tests/server/extension-routes.test.ts:21` (`'GET /api/feed/'` in the on-list) and `:28` (`off.has('GET /api/feed/')`): remove both; the file's header comment (line 1) names feed.
- [ ] `tests/build/route-clusters-mounted.test.ts:58`: drop `'feed'` from the cluster list.
- [ ] `tests/server/extension-registry.test.ts:51-55`: uses `feed` only as a made-up name for the off-switch; leave it.
- [ ] `tests/http/export/stats-size.test.ts:17,38,53` inserts into `activity_log` for the size check: unchanged (table stays).
- [ ] `bun test --isolate tests/http/ tests/server/ tests/build/ tests/integration/` per cluster folder (exit 133 is bun crashing, see CLAUDE.md), `bunx tsc --noEmit`, `cd frontend && bun run build`.

## 4. Pulse and labels

- [ ] Pulse (`frontend/src/pages/Pulse.tsx:394-410`): `loadFeed` swallows every error and just stops loading. With the plugin missing `getFeed` (`frontend/src/api/oracle.ts:298`) gets a 404 body and `res.json()` returns `{ error }`, so `data.events` is undefined and `pairEvents` throws into the catch. Make the catch set a "feed plugin not installed" message when the response is 404 (and check `res.ok` in `getFeed`).
- [ ] Stale labels: `src/routes/search/list.ts:52` (`GET /api/list` declares menu path `/feed`) and `src/routes/menu/menu-items.ts:12` (`['/api/list', '/feed']`): point them at the page `/api/list` really belongs to, or drop them.
- [ ] `tools/maw-plugin/index.ts:145` (`maw arra feed`, HTTP client of `GET /api/feed`): no change; it keeps working while the plugin is installed. Its `tool: 'oracle_feed'` is not a registered MCP tool.
- [ ] Docs naming the route: `docs/API.md:44`, `docs/http-api-reference.md:149`: add "(plugin `feed`)".

## 5. docs/RETIRED.md row (same PR as the removal)

| when | what | stopped | record (restore with) | succeeded by | why |
|---|---|---|---|---|---|
| (date of the PR) | built-in feed: `src/routes/feed/`, `src/feed/events.ts`, `src/extensions/feed/`, `frontend/src/pages/Feed.tsx`, the `feed` catalog entry | `ORACLE_DISABLE_EXTENSION=feed` and the catalog switch no longer exist; `GET`/`POST /api/feed/` are served by the plugin | `git show <sha>:src/routes/feed/feed-list.ts` (and the other files above); `feed.log` is not moved, the plugin reads the same file | plugin `feed` (`Soul-Brews-Studio/arra-feed`) | the activity feed leaves core in the plugin split (#3128); `activity_log` stays, it was never the feed's table |

## 6. Verify on a live server (not on :47790)

- [ ] POST then GET `/api/feed/` returns the event; `/feed` opens the page; the line written is readable by the old format (compare with `tail -1 $DATA/feed.log`).
- [ ] With auth on and no session: 401 on GET and POST (blocker 0).
- [ ] Pulse renders with the plugin on and shows the "not installed" text with it off.
- [ ] EPIC (#3128) and the map row: feed owns no table (`feed 174 activity_log` is wrong).
