# Set up a pad for a collective

One pad per collective. You need a collective already set up as solid-backoffice's how-to says (`config.ttl` with a roster, `membres.ttl`), on a Community Solid Server you can reach.

## 1. The collective's agent

The agent is a WebID **inside the collective's own pod** (for example `<pod>agent/card#me`), linked to the collective's account, with its own client credentials. It is not the owner.

On CSS 7: write the WebID document (`foaf:Agent`, `solid:oidcIssuer <issuer>`), then link it from the account page or the account API. The first link request answers 400 with a token: add it to the document as `solid:oidcIssuerRegistrationToken`, link again, remove the triple (`test/pods/cast.mjs`, `createAgent`, does exactly this). Then create client credentials for that WebID and keep the id and secret for `.env`.

Rules the owner writes for it:

| Resource | Rule |
|---|---|
| `config.ttl` | readable by everyone (the welcome screen of the backoffice needs it already) |
| `membres.ttl` | Read for the agent (members and the agent only; never public) |
| `pads/` (a folder) | Read, Write, Control for the agent **and** for you, on the folder and `acl:default` |

`pads/` and its first `.acl` are created by the owner, once. From then on the pad keeps that `.acl` in step with the roster. Create the folder by writing its `.acl` (CSS makes the folder):

```turtle
@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <OWNER-WEBID>; acl:accessTo <POD/pads/>; acl:default <POD/pads/>; acl:mode acl:Read, acl:Write, acl:Control.
<#agent> a acl:Authorization; acl:agent <AGENT-WEBID>;  acl:accessTo <POD/pads/>; acl:default <POD/pads/>; acl:mode acl:Read, acl:Write, acl:Control.
```

## 2. Register the pad at the provider

```sh
scripts/register-oidc-client.sh https://pod.example.org https://pad.example.org
```

prints `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`.

## 3. Configure and start

Copy `instance-template/` to the server, copy `.env.example` to `.env` and fill it in (every variable is described in it; the container stops and names what is missing). `docker compose up -d`. Add the gateway site (`instance-template/Caddyfile.example`, or `gateway/sites/pad-collective.caddy.example` in vps-infra). Optionally mount the vertical's skin (`mount-a-skin.md`).

## 4. Check it

Run `docs/manual-tests.md`. In short: a member signs in and edits; someone not on the roster signs in and is refused; the save button puts `pads/<pad>.md` on the pod; the member can read it, an outsider cannot.

## What the pad never does

It writes nowhere but `<pod>/pads/` (one write target, enforced in code and tested), never to a member's pod, and never puts a group in an ACL. Members need no pod of their own on this provider: a WebID at the provider is enough (v1 has one issuer).
