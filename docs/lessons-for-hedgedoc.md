# Lessons for solid-hedgedoc

Each blocker met while building solid-pad, how it was solved, and whether it carries over to a HedgeDoc 2 app (comparison: the project's `etherpad-vs-hedgedoc.md`). Add to it in every phase.

| # | Blocker | Solved by | Carries over? |
|---|---|---|---|
| 1 | The ready-made OIDC plugin needs a userinfo endpoint; CSS 7 has none. | Read the verified id_token (`sub` = `webid` = WebID) in `ep_solid_oidc`. | **Yes, and it matters more.** HedgeDoc 2 reads `userinfo` too (per the comparison); a roster OIDC bridge that issues its own tokens and serves a userinfo endpoint sidesteps this, and the id_token-only rule applies inside the bridge when it talks to CSS. |
| 2 | Registering a confidential client with CSS by hand. | `scripts/register-oidc-client.sh` (dynamic registration at `/.oidc/reg`, `scope: openid webid offline_access`, exact redirect URI). Optional since row 12: without it the pad is a public client named by its Client ID Document. | **Yes**: same script, other redirect URI. |
| 3 | The WebID is a URL; apps want a short username. Etherpad takes any string, HedgeDoc 2 does not (`^[a-zA-Z0-9-_.]{3,64}$`). | Not a problem for Etherpad. | **Bridge issues `preferred_username`** from the roster's `foaf:nick`. |
| 4 | The roster gate: Etherpad's `authorize` does not run on the websocket. | `handleMessage` re-checks the cached roster on every message and disconnects. | The principle carries: **gate every long-lived connection, not only the page load.** In HedgeDoc 2 this means the bridge ending sessions (back-channel logout), or a check at the realtime connection. |
| 5 | Unreadable roster must not mean "open". | `createRoster`: unreadable = deny; bounded stale copy (TTL 60 s + 10 min). | **Yes**, same module. |
| 6 | Etherpad ignores `NO_PROXY` once `https_proxy` is set. | Unset in the process. | Check the equivalent for HedgeDoc's backend. |
| 7 | Plugin install mechanics differ by Etherpad major (pnpm, one `--path` per call). | Sequential installs in the Dockerfile. | No: HedgeDoc has no plugins. |
| 8 | The pod root cannot be read off a URL, and CSS gives no `pim:storage`; `profile/` is private. | Walk up from the collective's `collective.ttl` (solid-kit ADR 006 §10; an old `config.ttl` only forwards) with the agent (first `pim:Storage` wins). | **Yes**: any sidecar writing Markdown to the pod needs it. |
| 9 | Getting the text out as Markdown. | Turndown over Etherpad's `getHTML`. | **No, and that is the point**: HedgeDoc's note IS Markdown, so a sidecar reads it by API and writes it; only the pod writer (`lib/snapshot.js`, `lib/target.js`) carries over. |
| 10 | "Never write to a member's pod" must be enforced. | `lib/target.js`: the only URL builder, refuses anything outside `<pod>/collective/snapshots/pad/` (tested with `..`, `%2e%2e`, hosts, absolute URLs). | **Yes**, verbatim. |
| 11 | Creating the collective agent on CSS (a second WebID in the collective's pod). | Link it to the collective's account; CSS asks for a verification token in the WebID document. | **Yes**: the same agent serves the bridge. |
| 12 | One issuer: members at another Solid provider could not sign in. | Multi-issuer in `ep_solid_oidc`: a Client ID Document (public client, PKCE, no registration), the provider chosen per sign-in (`?issuer=`: provider, pod address or WebID), and **the WebID's profile must name the provider that signed** (`lib/issuer.js`), every outgoing request behind an SSRF guard. | **Yes, in the bridge**: the bridge is the one OIDC client facing every Solid provider; the profile check and the guard carry over verbatim. |

- **A refusal must say who was refused and offer a way out.** The first real multi-provider sign-in (2026-12-06) ended on a bare "Forbidden": the person had picked their organisation's WebID at the provider, the provider remembered it, and every retry landed on the same page. Show the WebID and the reason, and sign in again with `prompt=consent` so the provider asks which WebID to use (`ep_solid_collective/lib/refusal.js`, the `authzFailure` hook).

