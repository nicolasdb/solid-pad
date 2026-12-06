# Threat model

What the pad protects, from whom, and what it does not.

## Who gets in

Only WebIDs on the collective's roster (`collective/members.ttl`) whose own profile also says `org:memberOf` the collective (the handshake, solid-kit ADR 006), the roster read from the pod by the collective's agent. A member who leaves removes that line and is out within the roster cache time (a minute), before anyone edits the roster. The profile is read without the agent's token; unreadable means no. The WebID comes from the id_token of the provider's login (`ep_solid_oidc`), so it cannot be typed in. The check runs on every page load and on **every websocket message** (Etherpad's `authorize` does not run on the websocket): a member removed from the roster is cut off within the roster cache (60 s by default), mid-session.

- **Unreadable roster means nobody enters.** A pod outage is bridged by the last good roster for at most 10 more minutes, then everyone is refused.
- **Any provider, vouched for by the profile.** A member signs in at any Solid provider (multi-issuer, 2026-12-06); `OIDC_ISSUER` is only the default. Since anyone can run a provider that signs an id_token carrying a member's WebID, the WebID's own profile must name the provider that signed (`solid:oidcIssuer`), checked after the login and before anything is stored (`ep_solid_oidc/lib/issuer.js`); unreadable profile means deny. Then the roster and the `memberOf` handshake decide, unchanged. Whoever controls a member's profile document controls that member's sign-in: that was already true of their pod.
- **The sign-in fetches addresses a stranger typed** (discovery, the provider's token endpoint, a profile). Every such request goes through a guard: https on port 443 to a public address only, no redirects, a timeout; the operator's default provider is the one exception. Residual: DNS rebinding between the guard's lookup and the connection.
- **A sign-in that is refused by the roster still adds an entry to Etherpad's in-memory `users`** (its WebID, no rights). Harmless, but it grows until restart.
- **A removed member keeps what they already saw**: copies, memory, the snapshot they downloaded. Etherpad cannot unsay it.

## What Etherpad does regardless of plugins

Etherpad always authorizes its **HTTP API** and **static files**, and `/admin` has only a password. The gateway must block `/api`, `/admin`, `/oidc`, `/stats` (`instance-template/Caddyfile.example`). The container is not published on a host port; only the gateway reaches it. If the gateway rule is missing, anyone who can guess a pad id can read and write it through the API. This is the first thing to check on a new instance.

## Where the pads are

In Etherpad's database, **unencrypted**. Whoever can read the server's disk or a backup can read every pad. Encryption is out of scope for v1 by decision. Pad ids are guessable but gated by sign-in: do not count on obscurity.

## The agent

The agent's credentials act as that WebID. It can read `collective/members.ttl` and `collective.ttl`, and write only `<pod>/collective/snapshots/pad/` (one write target, refused in code for any other URL, tested against `..`, encoded dots, other hosts and absolute URLs). It holds Control on `pads/` so it can keep that folder's `.acl` in step with the roster; a human owner always keeps Control too, and the agent refuses to rewrite an `.acl` that holds anything it did not write. It never writes to a member's pod.

## Sharing

Snapshots are readable by members: with sharing on, the snapshot folder's `.acl` lists each roster member by WebID with Read (never a group: ACP ignores groups). A removed member loses Read at the next sync (60 s by default). The snapshot header does not name who saved unless `SNAPSHOT_SAVED_BY=true`.

## Secrets

Only in `.env` and the container's environment. They are not logged and not in error messages. `settings.json` is rendered at every start with mode 0600 and never edited by hand.
