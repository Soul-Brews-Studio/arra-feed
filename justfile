# feed: the arra activity feed plugin (server side). `just` lists the recipes.
# ORACLE_DATA_DIR: where feed.log lives (default ~/.arra-oracle-v2). MAW_JS_URL: where maw-js answers (default http://localhost:3456).
plugins := env_var_or_default("ARRA_PLUGINS", env_var("HOME") + "/.arra/plugins")

default:
    @just --list

# parse every server file and the page module, and check plugin.json is valid JSON
check:
    bun build --no-bundle index.ts fd-*.ts --outdir /tmp/arra-feed-check >/dev/null
    for f in *.mjs; do [ -e "$f" ] && { node --check "$f" || exit 1; }; done; true
    bun -e 'JSON.parse(require("fs").readFileSync("plugin.json","utf8"))' && echo "ok: server files parse, plugin.json is JSON"

# the handler, the event parser, the tenant rules, and (when an arra checkout is found) parity with core's own feed
test:
    bun test --isolate tests/

# copy this checkout into arra's plugin folder (a no-op when it already is that folder)
install:
    #!/usr/bin/env bash
    set -euo pipefail
    dest="{{plugins}}/feed"
    if [ "$(cd "$dest" 2>/dev/null && pwd -P)" = "$(pwd -P)" ]; then echo "already installed here: $dest"; exit 0; fi
    mkdir -p "$dest"
    rsync -a --exclude .git --exclude node_modules --exclude tests --exclude scripts ./ "$dest/"
    echo "installed: $dest (arra picks it up without a restart)"

# bump the CalVer version (yy.m.d-alpha.HMM) in plugin.json and package.json; `just calver --check` only prints
calver *ARGS:
    bun scripts/calver.ts {{ARGS}}
