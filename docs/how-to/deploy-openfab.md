# Deploy the OpenFab pad (pad.openfab.be, Syntonie VPS)

The first instance. Every step is kept here with what it found, so that once it works on OpenFab this page can become the generic procedure for the other CSS instances (Maps of Making VPS next): the **Instance facts** table is the part that changes per server.

## Instance facts

| What | OpenFab (Syntonie VPS) | How it was found |
|---|---|---|
| Server | `ssh syntonie` (37.187.97.44), 2 GiB RAM | |
| Pad URL | `https://pad.openfab.be` | A record already on the VPS (2026-12-05) |
| Gateway | Caddy, repo `openfab-lab/syntonie-gateway`, one file per site in `caddy/sites/`, deployed by hand to `/srv/gateway` | |
| Gateway network | `gateway` (not `proxy`) → `PAD_NETWORK=gateway` | `docker network ls` |
| Upstream name | `pad-openfab:9001` (alias from `PAD_NAME`) | |
| Default OIDC issuer (a sign-in that names no provider; any Solid provider is accepted since PR 13) | `https://pod.syntonie.be/` | `solid:oidcIssuer` in `https://id.openfab.be/profile/card` |
| Collective | `https://openfab.pod.syntonie.be/collective.ttl#openfab` | public, `sc:roster <collective/members.ttl>` |
| Collective's WebID | `https://id.openfab.be/profile/card#me` (signs in at the issuer; `pim:storage` the pod) | the consent screen offers only this one |
| What a member's `org:memberOf` must name | the collective IRI above (`collective.ttl#openfab`), not the WebID | `parseMemberOf` compares with the `sc:Collective` of `COLLECTIVE_URL` |
| Image | `ghcr.io/nicolasdb/solid-pad:sha-<full commit>`, package public | anonymous pull of the manifest answers 200 |
| Current image tag | `sha-6c51801775bac341fff204e622381285538e8463` (since 2026-12-10) | `PAD_TAG` in `/srv/pad-openfab/.env` |

To check on a new server: the gateway network's name, the issuer (`solid:oidcIssuer` of the collective's WebID, not a guess from the pod's host), DNS, free memory.

## Two credentials (true of any collective app run as a server)

An app like the pad holds two different things, and neither is the other:

| `.env` | What it is | Where it comes from | What it can do |
|---|---|---|---|
| `OIDC_CLIENT_ID` / `SECRET` | The **app** registered at the provider, so it may ask "who is signing in" | `deploy/register-oidc.sh` (dynamic registration at `<issuer>/.oidc/reg`), bound to the app's callback URL | Nothing on any pod. A new domain needs a new registration. **Optional since PR 13:** without it the pad is a public client named by its Client ID Document (`/ep_solid_oidc/client.jsonld`) at every provider |
| `AGENT_CLIENT_ID` / `SECRET` | An **app token** (CSS client credentials) for the collective's agent's WebID | CSS account page `<issuer>/.account/` → App tokens → Create a token, WebID = the agent's | Exactly what WAC grants that WebID (the backoffice grants) |

The backoffice's "generate a connector" mints the same kind of app token for the same WebID, but the MCP connector keeps the id and secret and hands out an MCP URL: a server app cannot use that. So one agent WebID holds several tokens (connector, pad, …), each revocable alone; the rights are the WebID's, the same for all. Deleting a token does not end an access token already issued (short-lived).

Proposed for solid-backoffice: next to "generate a connector", "token for a server app", showing id and secret once.

## Steps

Who does what: **C** = Claude Code (ssh and git), **N** = Nicolas (backoffice UI, secrets).

| # | Step | Who | State |
|---|---|---|---|
| 1 | Image public on GHCR | N | done (found public 2026-12-05) |
| 2 | DNS `pad.openfab.be` → VPS | N | done |
| 3 | Gateway site: `deploy/openfab/pad-openfab.caddy` → `caddy/sites/pad.caddy` in syntonie-gateway (PR), copy to `/srv/gateway/caddy/sites/`, `caddy validate`, reload | C | done 2026-12-05 (syntonie-gateway PR 8, deployed before merge) |
| 4 | Register the pad at the issuer, after step 6 (the `.env` must exist): `sudo sh deploy/register-oidc.sh openfab <tag>` writes `OIDC_CLIENT_ID`/`SECRET` and a generated `ADMIN_PASSWORD` into `.env`, prints no secret | C | done 2026-12-05 (client id `b0qqL5KzW3arY_327mXfA`) |
| 5 | Agent: use the collective's agent (`intern-agent`, it already reads `members.ttl` through "Turn on sharing"); backoffice grant Write ("edit") on the snapshot folder; an **app token** for it on the CSS account page (see "Two credentials" below) | N | done 2026-12-05: grant on `collective/snapshots/` (pad/ did not exist), token `solid-pad` |
| 6 | `sudo deploy/install.sh openfab sha-<full commit>`: creates `/srv/pad-openfab/` and `.env`, stops | C | done 2026-12-05 (checkout of PR 4 in `~debian/solid-pad`) |
| 7 | Fill `AGENT_CLIENT_ID`, `AGENT_CLIENT_SECRET` in `/srv/pad-openfab/.env` (`sudo nano`) | N | done 2026-12-05 |
| 8 | Run the same command again: pulls and starts | N or C | done 2026-12-05: healthy in ~45 s, 228 MiB, `/` → 303 to the sign-in, `/admin` 404 |
| 9 | `docs/manual-tests.md` with a member, a person not on the roster, a member without `org:memberOf` | N | partly, 2026-12-05: member signs in, edits, button save lands on the pod. Outsider and missing `memberOf`: to do |

### Commands (step 6 and 8)

```sh
git clone https://github.com/nicolasdb/solid-pad && cd solid-pad
sudo deploy/install.sh openfab sha-<full commit>
```

First run: creates `/srv/pad-openfab/` with `compose.yml` and a `.env` (mode 600) from `deploy/openfab/env.example`, and stops. Fill the empty values, run the same command again: it pulls the image and starts the pad. To update, run it with a new tag. It never overwrites a `.env`.

### Update and look (after the first start)

- **Update to a new image:** in `/srv/pad-openfab/.env` set `PAD_TAG=sha-<full commit of main>` (CI publishes it once the `image` job of that commit is green), then `sudo docker compose pull -q && sudo docker compose up -d`. The container is `pad-openfab-pad-1`; healthy after ~45 s. **A restart cuts open tabs for ~45 s** ("You have been disconnected", 502): reload them.
- **Look:** the collective's design-system repo, one checkout per VPS (`/srv/openfab-design-system`, from `openfab-lab/design-system`), mounted with no rebuild (`docs/how-to/mount-a-skin.md`). Two lines in `.env`:
  ```
  COMPOSE_FILE=compose.yml:/srv/openfab-design-system/pad/compose.override.yml
  DESIGN_SYSTEM=/srv/openfab-design-system
  ```
  A change of look is a commit in that repo, then `sudo git -C /srv/openfab-design-system pull` and `sudo docker compose up -d --force-recreate` here.

## Log

- 2026-12-05. PR 3 merged (image `sha-6692207ea73588532eba41c74b0be31cb5a02e0c`). Checked on the server before any run: the gateway's network is `gateway`, so the first `install.sh` (which required a network called `proxy`) would have stopped at once. The network's name is now `PAD_NETWORK` in `.env`. Issuer, DNS and the public image confirmed (facts above). The gateway site gains the gateway's own `import security` and `import logs`.
- 2026-12-05. Gateway: `/srv/gateway/caddy` matched syntonie-gateway `main` (md5), so only `sites/pad.caddy` was added: validated on a copy with the running Caddy image (`caddy validate`, `caddy fmt`), copied, `docker exec gateway-caddy caddy reload`. Certificate issued on the first request; `https://pad.openfab.be/` answers 502 (no container yet), `/api/…` 404, the other sites unchanged.
- 2026-12-05. Step 6 then 4 (the order matters: registration writes into the `.env` that install.sh creates). The client was registered with node from the pad's image, so the host needs none and no secret crossed the session. The pod still has CSS's own `openfab.pod.syntonie.be/profile/card#me` (a foaf:Person with no issuer): not the collective's WebID, not used by the pad.

- 2026-12-05. Agent: an app token `solid-pad` for `intern-agent#me` made on `pod.syntonie.be/.account/` (the backoffice's connector button would not have shown the secret). Grant: "edit" on `collective/snapshots/`, `pad/` not created yet: the first save says whether the agent creates it (to record here). Pad started: OIDC discovery OK, sign-in redirects to `pod.syntonie.be/.oidc/auth` with the registered client. Memory after start: 865 MiB available.

- 2026-12-05, **temporary state**. To test with the one real member (WebID on `pod.nicolasdb.eu`): `OIDC_ISSUER=https://pod.nicolasdb.eu/` with its own client (`4C4Hshuyyi5PrkzJJmDTX`), and `AGENT_OIDC_ISSUER=https://pod.syntonie.be/`. Without that last line the agent's token (minted on syntonie) is sent to the wrong issuer: no roster, everyone refused, which looks like a sign-in bug. The syntonie client is kept as `#SYNTONIE` lines in `.env` (and `.env.bak-syntonie-issuer`). Rollback: uncomment those, drop the nicolasdb lines, `docker compose up -d`. While this lasts, WebIDs on `pod.syntonie.be` cannot sign in.

- 2026-12-05. **Agent session expired** after ~20 min: every roster read 401, everyone refused ("roster unreadable … denying everyone"). Client credentials have no refresh token; `lib/agent.js` never signed in again. Fixed in PR 5 (sign in again before expiry, once on 401); meanwhile a `docker compose restart` buys a fresh session.
- 2026-12-05. **First save** (button, pad `supertestOIDC`, revision 16): `collective/snapshots/pad/supertestOIDC.md` written, header source/revision/saved, readable in the backoffice. **`pad/` did not exist: the agent's PUT created it**, the grant being "edit" on `collective/snapshots/` (inherited). So an install needs no folder step; the grant can sit on `snapshots/`. Browser console: `GET /api/version-status` fails (the gateway blocks `/api`, Etherpad 3.3's update notice asks it), and missing i18n strings for the timeslider: both cosmetic, to fix in the skin/settings slice.

- 2026-12-05 18:05. **PR 5 proven:** entry and a save 23 min after the agent's first sign-in (it signs in again before its token expires, and once on a 401).
- 2026-12-05. **PR 6, Etherpad 3.3 settings:** `updates.tier: off` (no `/api/version-status` call, blocked at the gateway), `enableDarkMode: false` (Etherpad's own dark mode painted over the skin), `suppressPadDeletionTokenModal`, `enableMetrics: false`. A tab left open during a redeploy shows "disconnected": reload.
- 2026-12-06. **Look:** `openfab-lab/design-system` created (same layout as `mapsofmaking/design-system`, tokens synced with the claude.ai design system), cloned to `/srv/openfab-design-system`, mounted through `COMPOSE_FILE` + `DESIGN_SYSTEM` (above). Audit 57/57.
- 2026-12-06. **PR 7:** the home page of Etherpad 3.x mapped onto the skin (it ignores colibris's variables), menus and notices without animation, a confirmation drawn neutral and only errors in the danger colour (a successful save in OpenFab red read as an error), header shows `PAD_TITLE`. `ep_markdown` added.
- 2026-12-06. **PR 8, plugins added after the first start were never loaded.** `var/` is the named volume (the database); Docker fills it from the image only when it is created, so `var/installed_plugins.json` stayed at the first image's list. The entrypoint now writes the image's list at every start. Any instance would have hit this on its first plugin added.
- 2026-12-06. **PR 9, 10, 11, snapshot Markdown:** pad lines kept as hard line breaks (they were joined into one paragraph), `ep_headings2` for real headings, typed Markdown passed through unescaped (collectives type it by hand; no Etherpad plugin interprets it), nested lists indented (Etherpad writes a sub-list beside its item). `ep_author_neat2`: authorship as an underline.

- 2026-12-06. **PR 13, any Solid provider** (Client ID Document, the profile must name the provider that signed), after a security review that found and closed a forged-issuer hole before release. Deployed `sha-5025403…`; pod.syntonie.be and pod.mapsofmaking.org accept the pad's client document.
- 2026-12-06. **First real sign-in via pod.syntonie.be refused**: the person had picked the organisation's WebID (`id.syntonie.be/profile/card#me`) at the provider, which remembered it ("Let this app stay signed in", ticked by default), so every retry came back to Etherpad's bare "Forbidden". **PR 14**: a refusal page (WebID, reason, "Changer de compte" with `prompt=consent`). Deployed `sha-decea44…`.
- 2026-12-06. **Landing** (nicolasdb/solid-ui `examples/openfab-pad`, skin `kit`, built with `scripts/build.mjs`, stylesheet links made absolute under `/_landing/`): copied to `/srv/www/pad.openfab.be/_landing/`, gateway `sites/pad.caddy` replaced (old one kept as `/srv/gateway/pad.caddy.bak-2026-12-06`), validated on a copy with the running image, then `caddy reload`. `/` without the `express_sid` cookie serves the landing; with it, Etherpad as before. Checked: landing 200, its CSS and fonts 200, `/api` 404, `/p/…` to sign-in, the other sites on the gateway unchanged.
  To update it: rebuild in solid-ui, replace `/srv/www/pad.openfab.be/_landing/` (no reload needed).
- 2026-12-06 16:20. **Temporary state ended:** `OIDC_ISSUER` back to `https://pod.syntonie.be/` with its registered client; the `pod.nicolasdb.eu` lines kept as `#NICOLASDB` (backup `.env.bak-2026-12-06-nicolasdb-issuer`). Members on `pod.nicolasdb.eu` sign in through the landing's provider field (Client ID Document).
- 2026-12-06. **PR 16**: the signed-in WebID and "Se déconnecter" in the pad's toolbar and on its home page (nothing said which account was in use). **PR 17**: ways back to the landing (Cancel at the provider, the refusal page and sign-out all drop the session and its cookie, then go to `/`), and authorship keyed on the WebID, not the browser (same author on every device). Deployed `sha-4f443d338f629c21242afd4e769d4a4ec8edb0d5`.
- 2026-12-06. **PR 18, gateway only**: after sign-in the callback sends the person to `/`, now with the cookie, but the browser showed the landing from its cache until a manual refresh. `sites/pad.caddy` now sends `Cache-Control: no-cache` and `Vary: Cookie` with the landing. No new image.
- 2026-12-07. Checked: pad on `sha-4f443d3…` (healthy), the gateway site has PR 18's headers, 906 MiB available.
- 2026-12-07. **PR 20, signed-out visitors to the landing**: gateway `sites/pad.caddy` gains `/signin` (validated with the running Caddy, `caddy reload`; backup `/srv/gateway/pad.caddy.bak-2026-12-07`), then the image `sha-7a03c23aa6bc4a12a3fb4a8a6988ac7667b7c0c3` with `LANDING_PATH=/signin` (`.env` backup `.env.bak-2026-12-07-landing`). Checked with curl: `/p/test` and `/` with an unknown session cookie → 303 `/signin`, which serves the landing; the redirect sets a new session cookie that keeps the page asked for. Nicolas: a pad link from a saved snapshot opens the pad when signed in.
- 2026-12-07. **Skin not cached for 250 days**, gateway only: Etherpad sends `max-age=21600000` on `/static`, and the skin's `@import`ed `styles/skin.css` and `map.css` carry no `?v=`, so a new skin would not reach a returning browser. `sites/pad.caddy` sets `header @fresh >Cache-Control "no-cache"` on `/static/skins/solid-pad/*` (backup `/srv/gateway/pad.caddy.bak-2026-12-07b`, `caddy validate`, `caddy reload`; syntonie-gateway PR 10). Checked with curl: `skin.css` and `map.css` one `cache-control: no-cache`; other `/static` unchanged; `/signin` 200, `/api` `/admin` 404, `/p/test` 303; members.syntonie.be unchanged.
- 2026-12-07. **PR 23, sign-out to the WebID choice** (with PR 22): both pads moved to `sha-f85c033b7a21e2d2a71c8f794f304edaea7e6bf4`. Checked: sign-out ends on `/signin?switch=1`, the landing signs in with `prompt=consent`, and the provider asks which WebID.
- 2026-12-10. **login_hint deployed** (PR 26, with PR 27 docs): both pads moved to `sha-d416412cf709e751f1023340e85bfc6853e8c6f4`, by `pad-tag.sh` (run as `ssh -t <host> 'sudo sh ~/pad-tag.sh <dir> <tag>'`: without `-t`, sudo has no terminal for its password and nothing happens). Checked: `/ep_solid_oidc/login?issuer=…&login_hint=<WebID>` sends `login_hint` on to the provider; a provider on overlay 7.3.0-13 ticks that WebID on its consent page.
- 2026-12-10. **Remembered accounts deployed** (PR 29, landing solid-ui PR 4): `pad-tag.sh /srv/pad-openfab sha-6c51801775bac341fff204e622381285538e8463`, then the landing rebuilt from solid-ui (`node scripts/build.mjs examples/openfab-pad <openfab-design-system>/skins/kit/skin.css <…>/tokens/fonts <out>`, stylesheet links made absolute under `/_landing/styles/`) and copied over `/srv/www/pad.openfab.be/_landing/` (backup `_landing.bak-2026-12-10`). Only the mount div and script differ from the old page. Checked: `accounts.js` 200 once healthy (~60 s); a list link (`issuer=<WebID>&prompt=consent`) sends `prompt=consent` and `login_hint` to the provider. Manual test 2m pending.

## Open points

- ~~**Who am I, and sign out, inside the pad.**~~ The WebID and "Se déconnecter" in the toolbar and on the home page; sign-out clears the cookie (PR "account chip").
- ~~**A stale session cookie skips the landing.**~~ Settled by PR 20 (2026-12-07, below).
- ~~**Switch WebID after sign-out.**~~ "Se déconnecter" used to drop only the pad's session: the provider remembered the WebID ("Let this app stay signed in") and signing in again came back as the same one. Settled 2026-12-07: sign-out always ends on the landing with `?switch=1` (`<base>/signin?switch=1` with LANDING_PATH), the landing signs in with `prompt=consent`, and the provider asks which WebID.



- ~~**One issuer.**~~ Settled by PR 13 (2026-12-06): any Solid provider, the WebID's profile naming the one that signed (`docs/explanation/threat-model.md`). Members on `pod.nicolasdb.eu` sign in through the landing's provider field.
- **Memory.** About 1.1 GiB free on the VPS before the pad; watch `docker stats` after the start.
- ~~**Snapshot folder.**~~ Settled 2026-12-05: the grant on `snapshots/` is inherited and the agent's first save creates `pad/`.
- **Credentials in pads.** A pad's text lands in its history and, on save, on the collective's pod. Say so to members: no passwords in pads.
