# arra-feed

arra's activity feed as a plugin: oracles and hooks POST events to `/api/feed/`, arra keeps them as lines of `feed.log`, merges in the events of maw-js, and answers newest first with the list of oracles active in the last five minutes. Workspace > **Feed** is the Studio page (hidden from the bar until you tick it in the Menu editor).

## Install

```
maw plugin install Soul-Brews-Studio/arra-feed
```

Update: `maw plugin update feed`

No restart. Needs Bun and an arra with plugin SDK 0.2.1 or newer (`host.auth`, `host.tenant`); an older arra refuses the plugin instead of serving the feed open. The old built-in feed is gone from arra (`docs/RETIRED.md` there): without this plugin `/api/feed/` answers 404 and Pulse says the feed plugin is not installed.

## Quick start

Nothing to configure for a local arra and a local maw-js (`http://localhost:3456`).

```
curl -s -X POST 'http://127.0.0.1:47778/api/feed/' -H 'content-type: application/json' \
  -d '{"oracle":"my-oracle","event":"notice","project":"arra","session_id":"s1","message":"hello"}'
curl -s 'http://127.0.0.1:47778/api/feed/?limit=10'
curl -s 'http://127.0.0.1:47778/api/feed?oracle=my-oracle&event=notice&since=2026-12-08%2004:00:00'
```

| route | input | answers |
|---|---|---|
| `GET /api/feed/` (also `/api/feed`) | `limit` (default 50, at most 200), `oracle`, `event`, `since` (`YYYY-MM-DD HH:MM:SS`) | `{ events, total, active_oracles }`, newest first |
| `POST /api/feed/` (also `/api/feed`) | `oracle`, `event` (both required); `project`, `session_id`, `message` | `{ success, timestamp, tenant_id }`; 400 `Missing required fields: oracle, event` |

An event is `{ timestamp, oracle, host, event, project, session_id, message, tenant_id?, source: "local" | "maw-js" }`. A body field that is present but not a string is refused with 422.

## Configuration

| env | default | what |
|---|---|---|
| `ORACLE_DATA_DIR` | `~/.arra-oracle-v2` | holds `feed.log`; a tenant's file is `tenants/<id>/feed.log` beside it |
| `MAW_JS_URL` | `http://localhost:3456` | where maw-js answers `GET /api/feed?limit=100` (2 second limit) |
| `ORACLE_TENANT_API_KEYS`, `ORACLE_TENANT_TOKENS` | none | the tenant rules arra applies to every route; the plugin applies the same ones |

`plugin.json` also carries `config.MAW_JS_URL`, used when the env is not set.

## Notes

- **The file format did not change.** One line per event, fields joined by ` | `, the message after ` » `: `2026-12-08 04:29:00 | default | alpha | m5 | notice | arra | s1 » hello`. Lines written by the old built-in feed and by hooks read unchanged, and so do the older six-field lines without a tenant.
- **maw-js is optional.** If it does not answer within 2 seconds the list is the local events only; the plugin logs that at most once a minute.
- **Tenants.** `X-Oracle-Tenant` (also `X-Tenant-ID`, `X-Org-Id`, an API key) picks the file and filters the maw-js events to that tenant. arra resolves the tenant before the route runs (`ctx.host.tenant`), so bad headers answer 400 with arra's own texts.
- **Login.** `ctx.host.auth.isAuthenticated(request)` is the session check the built-in feed made: with auth on, a caller without a session (and not on the local network with the bypass on) gets `401 { error: "Unauthorized", requiresAuth: true }` on GET and POST. `ARRA_API_KEY` and `ARRA_API_TOKEN` are checked by arra itself on every plugin route. One difference: the built-in feed validated the body first, so a stranger posting a malformed body got 422; the plugin checks the session first and answers 401.
- **No table.** The feed never used `activity_log`; that table stays in arra, unused.
- **Parity with the built-in feed** is tested: `tests/golden/core-feed.json` holds what arra's own feed answered to 42 requests (status and body bytes, and the lines it appended to `feed.log`); `tests/parity.test.ts` replays them against this plugin through arra's loader. Re-record with `RECORD_GOLDEN=1` against an arra checkout that still has `src/routes/feed`.
- **The page** is `/feed` (a DOM page, hidden from the bar until ticked in the Menu editor).

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-feed && cd arra-feed
just test       # bun test --isolate tests/  (temp folders only; the real feed.log is never touched)
just check      # parse every server file and the page module, validate plugin.json
just install    # copy this checkout to ~/.arra/plugins/feed
```

The loader and parity tests need an arra checkout with SDK 0.2.1: set `ARRA_CORE_DIR` to it (default: a sibling `arra-oracle-v3`); without one they skip. Files stay at 250 lines or fewer. Server side: `index.ts`, `fd-handlers.ts`, `fd-events.ts`; the page is `feed.mjs`.

Versioning: CalVer `yy.m.d-alpha.HMM`, `just calver` to bump.
