# solid-pad

A collective's Etherpad with Solid sign-in. Members sign in with their WebID; only people on the collective's roster (`collective/members.ttl`) and say `org:memberOf` in their own profile get in; Markdown snapshots of the pads are saved to the collective's pod.

Status: **built, not yet deployed.** Login, the roster gate, snapshots, sharing and the skin work end to end against a throwaway Solid server (`scripts/smoke.sh`). No real instance has run it yet: `docs/manual-tests.md` is the list to run first. See `ROADMAP.md`.

## How it works

```
browser ─ OIDC ─▶ Community Solid Server  (id_token: sub = webid = WebID)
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

Step by step: `docs/how-to/set-up-a-pad.md`. Configuration is environment variables only; see `instance-template/.env.example`. Register the pad as an OIDC client once:

```sh
scripts/register-oidc-client.sh https://pod.example.org https://pad.example.org
```

## Developing

See `CLAUDE.md`. Licence: Apache-2.0; `plugins/ep_solid_oidc` is MIT (see its LICENSE).
