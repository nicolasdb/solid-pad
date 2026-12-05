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
| OIDC issuer | `https://pod.syntonie.be/` | `solid:oidcIssuer` in `https://id.openfab.be/profile/card` |
| Collective | `https://openfab.pod.syntonie.be/collective.ttl#openfab` | public, `sc:roster <collective/members.ttl>` |
| Collective's WebID | `https://id.openfab.be/profile/card#me` (signs in at the issuer; `pim:storage` the pod) | the consent screen offers only this one |
| What a member's `org:memberOf` must name | the collective IRI above (`collective.ttl#openfab`), not the WebID | `parseMemberOf` compares with the `sc:Collective` of `COLLECTIVE_URL` |
| Image | `ghcr.io/nicolasdb/solid-pad:sha-<full commit>`, package public | anonymous pull of the manifest answers 200 |

To check on a new server: the gateway network's name, the issuer (`solid:oidcIssuer` of the collective's WebID, not a guess from the pod's host), DNS, free memory.

## Two credentials (true of any collective app run as a server)

An app like the pad holds two different things, and neither is the other:

| `.env` | What it is | Where it comes from | What it can do |
|---|---|---|---|
| `OIDC_CLIENT_ID` / `SECRET` | The **app** registered at the provider, so it may ask "who is signing in" | `deploy/register-oidc.sh` (dynamic registration at `<issuer>/.oidc/reg`), bound to the app's callback URL | Nothing on any pod. A new domain needs a new registration |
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

## Log

- 2026-12-05. PR 3 merged (image `sha-6692207ea73588532eba41c74b0be31cb5a02e0c`). Checked on the server before any run: the gateway's network is `gateway`, so the first `install.sh` (which required a network called `proxy`) would have stopped at once. The network's name is now `PAD_NETWORK` in `.env`. Issuer, DNS and the public image confirmed (facts above). The gateway site gains the gateway's own `import security` and `import logs`.
- 2026-12-05. Gateway: `/srv/gateway/caddy` matched syntonie-gateway `main` (md5), so only `sites/pad.caddy` was added: validated on a copy with the running Caddy image (`caddy validate`, `caddy fmt`), copied, `docker exec gateway-caddy caddy reload`. Certificate issued on the first request; `https://pad.openfab.be/` answers 502 (no container yet), `/api/…` 404, the other sites unchanged.
- 2026-12-05. Step 6 then 4 (the order matters: registration writes into the `.env` that install.sh creates). The client was registered with node from the pad's image, so the host needs none and no secret crossed the session. The pod still has CSS's own `openfab.pod.syntonie.be/profile/card#me` (a foaf:Person with no issuer): not the collective's WebID, not used by the pad.

- 2026-12-05. Agent: an app token `solid-pad` for `intern-agent#me` made on `pod.syntonie.be/.account/` (the backoffice's connector button would not have shown the secret). Grant: "edit" on `collective/snapshots/`, `pad/` not created yet: the first save says whether the agent creates it (to record here). Pad started: OIDC discovery OK, sign-in redirects to `pod.syntonie.be/.oidc/auth` with the registered client. Memory after start: 865 MiB available.

- 2026-12-05, **temporary state**. To test with the one real member (WebID on `pod.nicolasdb.eu`): `OIDC_ISSUER=https://pod.nicolasdb.eu/` with its own client (`4C4Hshuyyi5PrkzJJmDTX`), and `AGENT_OIDC_ISSUER=https://pod.syntonie.be/`. Without that last line the agent's token (minted on syntonie) is sent to the wrong issuer: no roster, everyone refused, which looks like a sign-in bug. The syntonie client is kept as `#SYNTONIE` lines in `.env` (and `.env.bak-syntonie-issuer`). Rollback: uncomment those, drop the nicolasdb lines, `docker compose up -d`. While this lasts, WebIDs on `pod.syntonie.be` cannot sign in.

- 2026-12-05. **Agent session expired** after ~20 min: every roster read 401, everyone refused ("roster unreadable … denying everyone"). Client credentials have no refresh token; `lib/agent.js` never signed in again. Fixed in PR 5 (sign in again before expiry, once on 401); meanwhile a `docker compose restart` buys a fresh session.
- 2026-12-05. **First save** (button, pad `supertestOIDC`, revision 16): `collective/snapshots/pad/supertestOIDC.md` written, header source/revision/saved, readable in the backoffice. **`pad/` did not exist: the agent's PUT created it**, the grant being "edit" on `collective/snapshots/` (inherited). So an install needs no folder step; the grant can sit on `snapshots/`. Browser console: `GET /api/version-status` fails (the gateway blocks `/api`, Etherpad 3.3's update notice asks it), and missing i18n strings for the timeslider: both cosmetic, to fix in the skin/settings slice.

## Open points

- **Members on other providers cannot sign in (blocker for the real collective).** The one member today, Nicolas (`pod.nicolasdb.eu`, issuer `https://pod.nicolasdb.eu/`), says `org:memberOf` OpenFab but is sent to `pod.syntonie.be`'s login. Test with a person on `pod.syntonie.be`; several issuers is the next slice (a design change).

- **One issuer.** Only WebIDs that sign in at `pod.syntonie.be` can enter (`docs/explanation/threat-model.md`). A member whose WebID is on another provider cannot, for now.
- **Memory.** About 1.1 GiB free on the VPS before the pad; watch `docker stats` after the start.
- **Snapshot folder.** `collective/snapshots/pad/` may not exist yet. Check where the backoffice grant lands (on `snapshots/` with `acl:default`, or on `pad/` itself) and that the first save creates the folder.
