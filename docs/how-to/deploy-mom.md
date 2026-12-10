# Deploy: pad.mapsofmaking.org (Maps of Making, mom-team)

The step log of the MoM instance. The general steps are `set-up-a-pad.md`; OpenFab's log is `deploy-openfab.md`.

| What | Value |
|---|---|
| Server | MoM VPS (`ssh mom`), `/srv/pad-mom/` (root), `.env` root 600 |
| Gateway | mapsofmaking/vps-infra `gateway/sites/mom-pad.caddy` (source here: `deploy/mom/pad-mom.caddy`), network `proxy`, alias `pad-mom` |
| Collective | `https://mom-team.pod.mapsofmaking.org/collective.ttl#mom-team` |
| Default issuer | `https://pod.mapsofmaking.org/`, Client ID Document (no registered client); any Solid provider signs in |
| Agent | mom-team's `intra-agent`, app token on pod.mapsofmaking.org, backoffice grant "edit" on `collective/snapshots/` |
| Skin and landing | mapsofmaking/design-system `pad/` (`compose.override.yml`, `landing/`), checkout `/srv/mom-design-system` |
| Current image tag | `sha-6c51801775bac341fff204e622381285538e8463` (since 2026-12-10), `PAD_TAG` in `.env` |

## Update

- **Image**: `PAD_TAG` in `.env`, then `docker compose pull && docker compose up -d` in `/srv/pad-mom` (root).
- **Skin or landing**: a commit in design-system, `git -C /srv/mom-design-system pull`, then `docker compose up -d --force-recreate` (a single-file bind mount keeps the old file until the container is recreated). No reload of the gateway.
- **Gateway**: a PR in vps-infra, `git -C /srv/infra pull`, `docker exec gateway-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile` (no sudo: `/srv/infra` is nicolas's).

## Log

- 2026-12-07. **Installed** with `deploy/install.sh mom sha-b9cd058…` (PR 21: no registered client needed, a random admin password). Healthy, ~230 MiB of the 512 MiB limit. Routes checked: `/admin`, `/api`, `/stats` 404; sign-in goes to pod.mapsofmaking.org with PKCE and the client document.
- 2026-12-07. **A member could not choose their provider**: the one member to test has a WebID on pod.nicolasdb.eu, and with no landing every signed-out visitor was sent to pod.mapsofmaking.org (the direct link `/ep_solid_oidc/login?issuer=https://pod.nicolasdb.eu/` worked, nobody would guess it).
- 2026-12-07. **Landing and MoM skin** (design-system PR 22, vps-infra PR 25). The MoM gateway mounts no static folder, so the landing is served by the pad: mounted at `/static/skins/solid-pad/landing/`, `/signin` rewritten there. Gateway reloaded first, then `.env` got `DESIGN_SYSTEM`, `COMPOSE_FILE`, `LANDING_PATH=/signin` (backup `.env.bak-2026-12-07-163549`) and the container was recreated. Checked: `/` and `/p/…` 303 `/signin`; `/signin` 200 `no-cache`; its CSS, the MoM `skin.css` (paper `#f7f2e7`) and fonts 200; `?issuer=https://pod.nicolasdb.eu/` goes to that provider; `/admin`, `/api`, `/stats` 404; mapsofmaking.org unchanged.
  Etherpad sends `max-age=21600000` on `/static`: the gateway sets `no-cache` on the whole skin, `/static/skins/solid-pad/*` (landing, `index.css`, `pad.css`, `map.css`, `styles/`; widened 2026-12-07, vps-infra PR 26), or a skin change would not reach a returning browser for months. OpenFab's gateway sets the same since 2026-12-07 (syntonie-gateway PR 10).
- 2026-12-07. **End to end**: `pod.nicolasdb.eu/nicolas/profile/card#me` signed in through the landing (provider pod.nicolasdb.eu), entered (roster read by the agent), and the save button wrote pad `superMom` (revisions 4 and 9) to `mom-team.pod.mapsofmaking.org/collective/snapshots/pad/`. Before that, the collective's own WebID (`mom-team.pod.mapsofmaking.org/profile/card#me`), remembered by pod.mapsofmaking.org, was refused twice, as it should be (not a member): the same trap as OpenFab on 2026-12-06. Getting out took choosing pod.nicolasdb.eu on the landing: the refusal page's "switch account" went to `/?switch=1`, which Etherpad sent on to `/signin` without the `?switch`, so the provider was not asked to show its WebID choice (fix: solid-pad PR "sign-out to the WebID choice").
- 2026-12-07. **That fix deployed** (PR 23, with PR 22): both pads moved to `sha-f85c033b7a21e2d2a71c8f794f304edaea7e6bf4`. Checked: sign-out ends on `/signin?switch=1`, and the provider asks which WebID.
- 2026-12-10. **login_hint deployed** (PR 26, with PR 27 docs): both pads moved to `sha-d416412cf709e751f1023340e85bfc6853e8c6f4`, by `pad-tag.sh` (run as `ssh -t <host> 'sudo sh ~/pad-tag.sh <dir> <tag>'`: without `-t`, sudo has no terminal for its password and nothing happens). Checked: `/ep_solid_oidc/login?issuer=…&login_hint=<WebID>` sends `login_hint` on to the provider; a provider on overlay 7.3.0-13 ticks that WebID on its consent page.
- 2026-12-10. **Remembered accounts deployed** (PR 29, landing design-system PR 24): `pad-tag.sh /srv/pad-mom sha-6c51801775bac341fff204e622381285538e8463` after `git -C /srv/mom-design-system pull` (the recreate picks up the new landing). Checked: `/ep_solid_oidc/accounts.js` 200, JavaScript, `no-cache`; `/signin` carries `#pad-accounts` and the script. Manual test 2m pending.

## Open

- The landing is English (design-system `pad/landing/instance.json` `lang`).
- MoM's skin has no `--wall`/`--motif`: the landing is plain paper and ink.
