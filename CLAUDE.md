# CLAUDE.md

Guidance for Claude Code working in this repository. The map of how this repo relates to solid-kit, solid-backoffice, solid-css-overlay and the instances is solid-kit's `docs/atlas.md`; this file owns facts about the pad only.

## What this repo is

One Etherpad per collective. Members sign in with their Solid WebID; only the WebIDs on the collective's roster (`collective/members.ttl` plus the member's own `org:memberOf`, solid-kit ADR 006 §10) enter; Markdown snapshots are written to the collective's pod by one collective agent. Nothing is ever written to a member's pod. Etherpad is stock (pinned 3.x); everything else is plugins, a skin and rendered settings.

Plan, decisions and verification log: the project's `solid-pad/PLAN.md`. What the first run found: `docs/spike.md`. Keep `docs/lessons-for-hedgedoc.md` current: a later solid-hedgedoc app reuses it.

## Commands

```bash
npm install
npm test            # unit tests (plugins, settings renderer)
npm run test:pods   # throwaway CSS 7 + a cast (test/pods/); PODS_PORT to change 3456
npm run verify      # tests
```

`scripts/smoke.sh` runs a real Etherpad and a browser (`test/e2e/gate.mjs`) against a throwaway CSS; it needs a pinned Etherpad checkout and Node 24 (see its header).

### Verification has three layers, and they do not overlap

1. `npm test` and `npm run test:pods`: automated, no real provider. Tests carry the "this broke before" comments.
2. `scripts/smoke.sh`: a real Etherpad with the plugins against a throwaway CSS, in a browser.
3. `docs/manual-tests.md`: real sign-in at the real provider, a phone, removal during a session. **Not covered by 1 or 2; never claim otherwise.**

## Running Etherpad locally

Etherpad 3.x needs **Node >= 24**. Unset `https_proxy`/`http_proxy` for it (it ignores `NO_PROXY`). Plugins: `pnpm run plugins i --path <dir>`, **one per call, sequentially**.

## Rules that are easy to break

- **Never patch Etherpad core.** Plugins, a skin, settings.
- **Unreadable roster means deny**, never allow. Bounded stale copy only (`ep_solid_collective/lib/roster.js`).
- **`authorize` does not run on the websocket.** The roster is re-checked in `handleMessage`; do not remove it.
- **The WebID is the username**, from the id_token's `webid` claim; never from a userinfo call (CSS has none).
- **Never derive a pod root from a URL's shape**: read `pim:storage`.
- **Never put a group in an ACL**: one WebID per rule (solid-kit ADR 003 and 006; ACP ignores groups).
- **One write target**: the collective's pod. Any other URL is refused in code and tested.
- **Secrets only in `.env`**, never in settings files, logs or errors. `settings.json` is rendered at start by `start/render-settings.js`; never edit it by hand.
- **A skin is a mount, not a rebuild** (design-system ADR 011). `state-*` and `green` tokens are protected meaning; never map them to a slot.
- **Sharing is the roster's mirror**: The snapshot folder's `.acl` (opt-in, `SHARE_WITH_MEMBERS`) is written only by `lib/acl.js` (conditional, refuses what it cannot represent, a human owner keeps Control). Do not add a second writer.
- `ep_solid_snapshot/lib/{collective,roster,agent}.js` are copies of `ep_solid_collective/lib`; `copies.test.js` keeps them equal.
- **Plugin edits and Etherpad**: a path install of the same version keeps the old copy; delete `src/plugin_packages/.versions/<name>@*` first (smoke.sh does).
- **Copied code names its source commit** (kit ADR 004, superseded by ADR 015: protocol code now belongs in the package solid-kit-core, which does not hold this code yet, so the pad still copies it): `lib/collective.js` is solid-backoffice `3147a0c`, plus `resolveCollective` (collective.ttl, `owl:sameAs` from an old config.ttl) and `parseMemberOf` (the handshake) written here for ADR 006 §10; carry them back if the backoffice wants them.
- **Workflow**: everything goes into `main` by PR (decided 2026-12-07; there is no `dev` branch). Each push to `main` publishes `ghcr.io/nicolasdb/solid-pad:sha-<full commit>` (`.github/workflows/image.yml`); an instance pins that tag (`PAD_TAG` in its `.env`) and moves only when someone deploys it (`docs/how-to/deploy-*.md`). Procedure or protocol changes (where snapshots live, anything in ADR 006) are proposals to deliberate, not commits.
- The Etherpad HTTP API and `/admin` are always "authorized" by Etherpad; the gateway must block them.
- Comments saying what went wrong before are the most valuable content here. Keep them.
