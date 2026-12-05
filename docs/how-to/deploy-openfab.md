# Deploy the OpenFab pad (pad.openfab.be, Syntonie VPS)

The pod (`openfab.pod.syntonie.be`) and the pad are on the same server, so the agent's reads stay local. Nothing here is automatic except what one script does when you run it.

## Once, before the script

1. **Image.** CI publishes `ghcr.io/nicolasdb/solid-pad:sha-<full commit>` on every push to `main`. A new GHCR package is private: make it public (package settings), or run `docker login ghcr.io` on the server.
2. **Agent.** In the backoffice, mint an agent on the OpenFab pod, grant it **Write on `collective/snapshots/pad/`**, and create its client credentials (`AGENT_CLIENT_ID`, `AGENT_CLIENT_SECRET`). The agent must also read `collective/members.ttl` ("Turn on sharing" gives that).
3. **Provider client.** `scripts/register-oidc-client.sh <issuer> https://pad.openfab.be` prints `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. Use the issuer the OpenFab WebIDs (`id.openfab.be`) are served by.
4. **Gateway.** Add `deploy/openfab/pad-openfab.caddy` to the Syntonie gateway (PR in openfab-lab/syntonie-gateway) and reload Caddy. `pad.openfab.be` must resolve to the VPS first (OVH DNS).

## The script

```sh
git clone https://github.com/nicolasdb/solid-pad && cd solid-pad
sudo deploy/install.sh openfab sha-<full commit>
```

First run: creates `/srv/pad-openfab/` with `compose.yml` and a `.env` (mode 600) from `deploy/openfab/env.example`, and stops. Fill the empty values in that `.env`, run the same command again: it pulls the image and starts the pad. To update, run it with a new tag. It never overwrites a `.env`.

## Check

`docs/manual-tests.md`, with a member, a person not on the roster, and a member without `org:memberOf` in their profile.
