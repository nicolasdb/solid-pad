#!/bin/sh
# Registers solid-pad as an OIDC client with a Community Solid Server (dynamic registration) and
# prints the two lines for the instance .env. Run once per deployment.
#
#   scripts/register-oidc-client.sh https://pod.example.org https://pad.example.org
#
# What the spike found (docs/spike.md): CSS 7.3 answers 201 to this request at /.oidc/reg, takes
# `scope: "openid webid offline_access"`, and the consent screen shows `client_name` and the id.
# The redirect URI must match exactly, so a pad moved to another domain needs a new registration.
set -eu
issuer="${1:?usage: $0 <issuer url> <pad public url>}"
pad="${2:?usage: $0 <issuer url> <pad public url>}"
issuer="${issuer%/}"; pad="${pad%/}"
name="${CLIENT_NAME:-solid-pad}"

reply=$(curl -fsS -X POST "$issuer/.oidc/reg" -H 'Content-Type: application/json' -d "{
  \"client_name\": \"$name\",
  \"redirect_uris\": [\"$pad/ep_solid_oidc/callback\"],
  \"grant_types\": [\"authorization_code\", \"refresh_token\"],
  \"response_types\": [\"code\"],
  \"token_endpoint_auth_method\": \"client_secret_post\",
  \"scope\": \"openid webid offline_access\"
}")

id=$(printf '%s' "$reply" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).client_id))')
secret=$(printf '%s' "$reply" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).client_secret))')
echo "OIDC_CLIENT_ID=$id"
echo "OIDC_CLIENT_SECRET=$secret"
