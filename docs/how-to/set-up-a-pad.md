# Set up a pad for a collective

One pad per collective. You need a collective already set up as solid-backoffice's how-to says (solid-kit ADR 006 §10: `collective.ttl` declaring `sc:roster <collective/members.ttl>`), on a Community Solid Server you can reach.

## 1. The collective's agent

Mint the agent in the **backoffice** (solid-backoffice, You → agents): it creates the WebID (`<pod>/profile/<name>#me`), the connector token and the folder grants. There is one kind of agent; the pad's writer is not special. Grant it **Write on `collective/snapshots/pad/`** (or the folder you chose with `PADS_PATH`), and from the same screen create the client credentials the pad needs (`AGENT_CLIENT_ID`, `AGENT_CLIENT_SECRET`). Server code only: these credentials act as the WebID with full owner power, so they never reach a browser.

What it must be able to do:

| Resource | Rule |
|---|---|
| `collective.ttl` | public (anyone can read it) |
| `collective/members.ttl` | Read for the agent. "Turn on sharing" in the backoffice already gives the collective's agent Read on `collective/` and `inbox/`; use that agent or one granted the same |
| `collective/snapshots/pad/` | Write for the agent. Members read it through the rules `collective/` passes down |

Only if you set `SHARE_WITH_MEMBERS=true` (off by default) does the pad write the snapshot folder's own `.acl` from the roster; then the agent needs Control there and you keep it. Create the folder by writing its `.acl` (CSS makes the folder):

```turtle
@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <OWNER-WEBID>; acl:accessTo <POD/collective/snapshots/pad/>; acl:default <POD/collective/snapshots/pad/>; acl:mode acl:Read, acl:Write, acl:Control.
<#agent> a acl:Authorization; acl:agent <AGENT-WEBID>;  acl:accessTo <POD/collective/snapshots/pad/>; acl:default <POD/collective/snapshots/pad/>; acl:mode acl:Read, acl:Write, acl:Control.
```

## 2. The pad at the providers

Nothing to do: the pad identifies itself to every Solid provider with its Client ID Document,
`<PUBLIC_URL>/ep_solid_oidc/client.jsonld` (the gateway must let `/ep_solid_oidc/` through; the
example Caddyfile does). Optionally, a client registered at the default provider:

```sh
scripts/register-oidc-client.sh https://pod.example.org https://pad.example.org
```

prints `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`.

The pad reaches every https provider, the default one included, only at a **public address**
(the sign-in's SSRF guard). If `OIDC_ISSUER`'s name resolves to a private address from inside the
pad's container (split DNS, `extra_hosts`, the pod on the same Docker network by name), every
sign-in fails: let it resolve to its public address.

## 3. Configure and start

Copy `instance-template/` to the server, copy `.env.example` to `.env` and fill it in (every variable is described in it; the container stops and names what is missing). `docker compose up -d`. Add the gateway site (`instance-template/Caddyfile.example`, or `gateway/sites/pad-collective.caddy.example` in vps-infra). Optionally mount the vertical's skin (`mount-a-skin.md`).

## 4. Check it

Run `docs/manual-tests.md`. In short: a member signs in and edits; someone not on the roster, or on it but without `org:memberOf` in their profile, signs in and is refused; the save button puts `collective/snapshots/pad/<pad>.md` on the pod; the member can read it, an outsider cannot.

## What the pad never does

It writes nowhere but `<pod>/collective/snapshots/pad/` (one write target, enforced in code and tested), never to a member's pod, and never puts a group in an ACL. Members need no pod on the collective's provider: a WebID at any Solid provider is enough, if their profile names that provider.
