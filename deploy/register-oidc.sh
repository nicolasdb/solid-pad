#!/bin/sh
# Registers a pad at its provider and writes OIDC_CLIENT_ID / OIDC_CLIENT_SECRET into its .env.
# Also fills ADMIN_PASSWORD if empty. Never prints a secret; idempotent (skips what is filled).
#   sudo sh deploy/register-oidc.sh <name> <tag>     after install.sh has created /srv/pad-<name>/.env
# Reads OIDC_ISSUER and PUBLIC_URL from that .env. Runs node from the pad's own image (the host
# needs no node). Same request as scripts/register-oidc-client.sh. First run: OpenFab, 2026-12-05.
set -eu
name=${1:?name, e.g. openfab}; tag=${2:?image tag, e.g. sha-<commit>}
env=/srv/pad-$name/.env
[ -f "$env" ] || { echo "$env not found: run install.sh first" >&2; exit 1; }
img=ghcr.io/nicolasdb/solid-pad:$tag
val() { sed -n "s/^$1=//p" "$env" | tail -n 1; }
put() { sed -i "s|^$1=.*|$1=$2|" "$env"; }
if [ -z "$(val OIDC_CLIENT_ID)" ]; then
  issuer=$(val OIDC_ISSUER); pad=$(val PUBLIC_URL)
  [ -n "$issuer" ] && [ -n "$pad" ] || { echo "OIDC_ISSUER and PUBLIC_URL must be set in $env" >&2; exit 1; }
  docker pull -q "$img" >/dev/null
  reply=$(docker run --rm -e ISSUER="${issuer%/}" -e PAD="${pad%/}" -e NAME="solid-pad ($name)" --entrypoint node "$img" -e '
    const {ISSUER, PAD, NAME} = process.env;
    fetch(ISSUER + "/.oidc/reg", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({
      client_name: NAME, redirect_uris: [PAD + "/ep_solid_oidc/callback"],
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post", scope: "openid webid offline_access"})})
    .then(async (r) => { const j = await r.json();
      if (!r.ok || !j.client_id || !j.client_secret) { console.error("registration failed: " + r.status); process.exit(1); }
      console.log(j.client_id + " " + j.client_secret); })')
  put OIDC_CLIENT_ID "${reply%% *}"; put OIDC_CLIENT_SECRET "${reply#* }"
  echo "registered: OIDC_CLIENT_ID=${reply%% *}"
else echo "OIDC client already in $env: skipped"; fi
if [ -z "$(val ADMIN_PASSWORD)" ]; then put ADMIN_PASSWORD "$(head -c 24 /dev/urandom | base64 | tr -d '/+=')"; echo "ADMIN_PASSWORD generated"; fi
# What is filled, never the values.
grep -E '^[A-Z_]+=' "$env" | sed 's/=.\{1,\}$/=(set)/'
