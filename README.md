# arra-feed

arra's activity feed as a plugin: oracles and hooks POST events to `/api/feed/`, arra keeps them as lines of `feed.log`, merges in the events of maw-js, and answers newest first with the list of oracles active in the last five minutes. Workspace > **Feed** is the Studio page (hidden from the bar until you tick it in the Menu editor).

## Install

```
maw plugin install Soul-Brews-Studio/arra-feed
arra plugin install Soul-Brews-Studio/arra-feed
```

Update: `maw plugin update feed`

No restart: the plugin lands in `~/.arra/plugins/feed`. Needs Bun.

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
- **Tenants.** `X-Oracle-Tenant` (also `X-Tenant-ID`, `X-Org-Id`, an API key) picks the file and filters the maw-js events to that tenant. Bad headers answer 400 with arra's own texts.
- **No table.** The feed never used `activity_log`; that table stays in arra, unused.
- **Parity with the built-in feed** is tested: `tests/parity.test.ts` sends the same requests to arra's own feed and to this plugin and compares status and body byte for byte, and the line appended to `feed.log`.
- **Phase A.** Until the host API lands the plugin cannot see arra's login session, so it does not gate calls by itself; see `PHASE-B.md` before the built-in feed is removed.

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-feed && cd arra-feed
just test       # bun test --isolate tests/  (temp folders only; the real feed.log is never touched)
just check      # parse every server file and the page module, validate plugin.json
just install    # copy this checkout to ~/.arra/plugins/feed
```

The loader and parity tests need an arra checkout: set `ARRA_CORE_DIR` to it (default: a sibling `arra-oracle-v3`); without one they skip. Files stay at 250 lines or fewer. Server side: `index.ts`, `fd-handlers.ts`, `fd-tenant.ts`, `fd-events.ts`; the page is `feed.mjs`.
