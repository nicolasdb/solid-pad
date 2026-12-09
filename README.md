# solid-pad

A collective's Etherpad with Solid sign-in. Members sign in with their WebID; only people on the collective's roster (`collective/members.ttl`) and say `org:memberOf` in their own profile get in; Markdown snapshots of the pads are saved to the collective's pod.

Status: **live.** Two pads run it: `pad.openfab.be` (OpenFab, on the Syntonie VPS, since 2026-12-05) and `pad.mapsofmaking.org` (Maps of Making, since 2026-12-07). Members sign in with a WebID from any Solid provider (since PR 13); the WebID's profile must name the provider that signed. `scripts/smoke.sh` runs it end to end against a throwaway Solid server; `docs/manual-tests.md` is what only a real instance can check. Each instance's log: `docs/how-to/deploy-*.md`. Index of the docs: `docs/README.md`. See `ROADMAP.md`.

## How it works

```
browser ─ OIDC ─▶ any Solid provider      (id_token: sub = webid = WebID; the profile must name the provider)
   │
   ▼
Etherpad 3.x ─ ep_solid_oidc ──────── WebID is the username
             ─ ep_solid_collective ── roster check on page load AND on every websocket message
             ─ ep_solid_snapshot ──── Markdown to the collective's pod; snapshot folder's .acl can follow the roster (opt-in)
```

- `plugins/ep_solid_oidc`: a fork of `ep_openid_connect` (MIT) that reads the id_token. CSS has no userinfo endpoint.
- `plugins/ep_solid_collective`: the gate. The roster is read with the collective agent's credentials; unreadable means nobody enters.
- `start/render-settings.js`: renders `settings.json` from environment variables at every start.

**Pads live unencrypted in Etherpad's database.** Encryption is out of scope for v1. Whoever can read the server can read the pads.

## Run it

Step by step: `docs/how-to/set-up-a-pad.md`. Configuration is environment variables only; see `instance-template/.env.example`. No client registration is needed: the pad identifies itself to every Solid provider with its Client ID Document, `<PUBLIC_URL>/ep_solid_oidc/client.jsonld` (the gateway must let `/ep_solid_oidc/` through). Optionally, a client registered at the default provider:

```sh
scripts/register-oidc-client.sh https://pod.example.org https://pad.example.org
```

## Developing

See `CLAUDE.md`. Licence: Apache-2.0; `plugins/ep_solid_oidc` is MIT (see its LICENSE).
