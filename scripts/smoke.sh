#!/bin/sh
# The whole thing, on one machine: a throwaway Community Solid Server with a cast, a stock
# Etherpad checkout with our plugins and skin, and a browser run (test/e2e/gate.mjs).
# Layer 2 of the verification in CLAUDE.md. Needs:
#   IMAGE         optional: a built image (docker build -t solid-pad:dev .) to run instead of a checkout;
#                 then ETHERPAD_DIR and NODE24 are not needed (host networking, so localhost works)
#   ETHERPAD_DIR  a checkout of ether/etherpad-lite at the pinned tag, `pnpm install` done
#   NODE24        directory holding a Node >= 24 `node` (Etherpad 3 refuses Node 22)
#   CHROMIUM      optional: a Chrome/Chromium binary for Playwright
#   MOUNT_SKIN    optional: a design-system checkout whose skin is mounted instead of the default
#   SHOTS         optional: a directory for desktop and phone screenshots
# Leaves the CSS and Etherpad stopped. Output: one ok/FAIL line per check.
set -eu
if [ -z "${IMAGE:-}" ]; then
  : "${ETHERPAD_DIR:?checkout of etherpad-lite (or set IMAGE to test the built image)}"
  : "${NODE24:?directory with node >= 24}"
fi
here=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
pad=http://localhost:9001; css=http://localhost:3456

# Etherpad installs a global proxy from these and ignores NO_PROXY (docs/spike.md).
unset https_proxy http_proxy HTTPS_PROXY HTTP_PROXY
export NO_PROXY=localhost,127.0.0.1

cleanup() { kill "${css_pid:-}" "${pad_pid:-}" 2>/dev/null || true; pkill -f "node/server.ts" 2>/dev/null || true; rm -rf "$work"; }
trap cleanup EXIT INT TERM

cd "$here"
node test/e2e/cast.mjs "$work/cast.json" >"$work/css.log" 2>&1 & css_pid=$!
for _ in $(seq 120); do [ -s "$work/cast.json" ] && break; sleep 1; done
[ -s "$work/cast.json" ] || { echo "the test server did not come up"; cat "$work/css.log"; exit 1; }

eval "$(scripts/register-oidc-client.sh "$css" "$pad")"
cast() { node -e "const c=require('$work/cast.json');console.log(c.$1)"; }

if [ -n "${IMAGE:-}" ]; then
  [ -z "${MOUNT_SKIN:-}" ] || skin_mounts="-v $MOUNT_SKIN/skins/kit/skin.css:/opt/etherpad-lite/src/static/skins/solid-pad/styles/skin.css:ro -v $MOUNT_SKIN/tokens/fonts:/opt/etherpad-lite/src/static/skins/solid-pad/fonts/skin:ro"
  # shellcheck disable=SC2086
  docker run -d --rm --name solid-pad-smoke --network host ${skin_mounts:-} \
    -e PUBLIC_URL=$pad -e OIDC_ISSUER="$css/" -e OIDC_CLIENT_ID=$OIDC_CLIENT_ID -e OIDC_CLIENT_SECRET=$OIDC_CLIENT_SECRET \
    -e COLLECTIVE_URL="$css/coll/collective.ttl#spike" -e AGENT_CLIENT_ID=$(cast agent.id) -e AGENT_CLIENT_SECRET=$(cast agent.secret) \
    -e ADMIN_PASSWORD=0123456789abcdef0123 -e SKIN_NAME=solid-pad -e SHARE_WITH_MEMBERS=true COLLECTIVE_OWNER_WEBIDS=$(cast coll.webId) -e ACL_SYNC_SECONDS=2 \
    -e ROSTER_TTL_SECONDS=2 -e ROSTER_STALE_SECONDS=1 -e SNAPSHOT_IDLE_SECONDS=2 -e SNAPSHOT_MAX_WAIT_SECONDS=10 \
    "$IMAGE" >/dev/null
  trap 'docker rm -f solid-pad-smoke >/dev/null 2>&1 || true; cleanup' EXIT INT TERM
  for _ in $(seq 120); do curl -s -o /dev/null "$pad/" && break; sleep 1; done
else
cd "$ETHERPAD_DIR"
export PATH="$NODE24:$PATH"
# A path install of the SAME version keeps the copy it made before (src/plugin_packages/.versions/),
# so an edited plugin would silently run its old code: drop the copies first (docs/spike.md).
for p in ep_solid_oidc ep_solid_collective ep_solid_snapshot; do
  rm -rf "src/plugin_packages/$p" src/plugin_packages/.versions/"$p"@*
  pnpm run plugins i --path "$here/plugins/$p" >/dev/null
done
rm -rf src/static/skins/solid-pad && cp -r "$here/skin/solid-pad" src/static/skins/solid-pad
# The mount contract, simulated: a vertical's skin.css over styles/skin.css, its fonts at fonts/skin/
# (what pad/compose.override.yml does with volumes). e.g. MOUNT_SKIN=/path/design-system
if [ -n "${MOUNT_SKIN:-}" ]; then
  cp "$MOUNT_SKIN/skins/kit/skin.css" src/static/skins/solid-pad/styles/skin.css
  cp "$MOUNT_SKIN"/tokens/fonts/* src/static/skins/solid-pad/fonts/skin/
fi

PUBLIC_URL=$pad OIDC_ISSUER="$css/" OIDC_CLIENT_ID=$OIDC_CLIENT_ID OIDC_CLIENT_SECRET=$OIDC_CLIENT_SECRET \
COLLECTIVE_URL="$css/coll/collective.ttl#spike" AGENT_CLIENT_ID=$(cast agent.id) AGENT_CLIENT_SECRET=$(cast agent.secret) \
ADMIN_PASSWORD=0123456789abcdef0123 SKIN_NAME=solid-pad SHARE_WITH_MEMBERS=true COLLECTIVE_OWNER_WEBIDS=$(cast coll.webId) ACL_SYNC_SECONDS=2 ROSTER_TTL_SECONDS=2 ROSTER_STALE_SECONDS=1 SNAPSHOT_IDLE_SECONDS=2 SNAPSHOT_MAX_WAIT_SECONDS=10 \
DB_SETTINGS="{\"filename\":\"$work/pad.sqlite\"}" \
  node "$here/start/render-settings.js" "$ETHERPAD_DIR/settings.json"
pnpm run prod >"$work/etherpad.log" 2>&1 & pad_pid=$!
for _ in $(seq 120); do curl -s -o /dev/null "$pad/" && break; sleep 1; done
fi

cd "$here"
CAST="$work/cast.json" PAD=$pad CSS="$css/" node test/e2e/gate.mjs
