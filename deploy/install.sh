#!/usr/bin/env bash
# Install or update one pad on a server. Idempotent: run it again to update.
#   sudo ./install.sh <name> <tag>        e.g.  sudo ./install.sh openfab sha-abc1234
# Creates /srv/pad-<name>/ with compose.yml, and a .env (mode 600) from the template only if there
# is none. It never overwrites a .env and never prints a secret. It starts the pad only when .env
# has no empty required value. Needs docker, and the gateway's external docker network: PAD_NETWORK
# in .env (`proxy` when unset; `gateway` on the Syntonie VPS).
set -euo pipefail
name=${1:?name, e.g. openfab}; tag=${2:?image tag, e.g. sha-<commit>}
here=$(cd "$(dirname "$0")" && pwd)
dir=/srv/pad-$name
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }

install -d -m 755 "$dir"
install -m 644 "$here/../instance-template/compose.yml" "$dir/compose.yml"
if [ ! -f "$dir/.env" ]; then
  src="$here/$name/env.example"; [ -f "$src" ] || src="$here/../instance-template/.env.example"
  install -m 600 "$src" "$dir/.env"
  echo "created $dir/.env: fill in the empty values (secrets), then run this again"
fi
chmod 600 "$dir/.env"
net=$(sed -n 's/^PAD_NETWORK=//p' "$dir/.env" | tail -n 1); net=${net:-proxy}
docker network inspect "$net" >/dev/null 2>&1 || { echo "docker network '$net' not found: is the gateway up? (PAD_NETWORK in $dir/.env)" >&2; exit 1; }
# PAD_TAG and PAD_NAME are the only values this script owns (PAD_NAME gives the gateway the pad's name: pad-<name>).
if grep -q '^PAD_NAME=' "$dir/.env"; then sed -i "s|^PAD_NAME=.*|PAD_NAME=$name|" "$dir/.env"; else echo "PAD_NAME=$name" >> "$dir/.env"; fi
if grep -q '^PAD_TAG=' "$dir/.env"; then sed -i "s|^PAD_TAG=.*|PAD_TAG=$tag|" "$dir/.env"; else echo "PAD_TAG=$tag" >> "$dir/.env"; fi
# Etherpad's local admin: nobody types it (/admin is blocked at the gateway), so a random one when empty.
# Used to come from register-oidc.sh, which a pad without a registered client never runs.
if grep -q '^ADMIN_PASSWORD=$' "$dir/.env"; then
  pw=$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | head -c 32)
  sed -i "s|^ADMIN_PASSWORD=$|ADMIN_PASSWORD=$pw|" "$dir/.env"; unset pw
  echo "ADMIN_PASSWORD generated in $dir/.env"
fi

# OIDC_CLIENT_ID/SECRET are not required: optional since multi-issuer (PR 13), the pad is then a
# public client named by its Client ID Document. render-settings.js has the same list.
empty=$(grep -E '^(PUBLIC_URL|OIDC_ISSUER|COLLECTIVE_URL|AGENT_CLIENT_ID|AGENT_CLIENT_SECRET|ADMIN_PASSWORD)=' "$dir/.env" | sed -n 's/^\([A-Z_]*\)=$/\1/p' | tr '\n' ' ')
if [ -n "$empty" ]; then echo "not started: still empty in $dir/.env: $empty"; exit 0; fi
cd "$dir"
docker compose pull
docker compose up -d
docker compose ps
