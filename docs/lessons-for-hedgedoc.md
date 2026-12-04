# Lessons for solid-hedgedoc

Each blocker met while building solid-pad, how it was solved, and whether it carries over to a HedgeDoc 2 app (comparison: the project's `etherpad-vs-hedgedoc.md`). Add to it in every phase.

| # | Blocker | Solved by | Carries over? |
|---|---|---|---|
| 1 | The ready-made OIDC plugin needs a userinfo endpoint; CSS 7 has none. | Read the verified id_token (`sub` = `webid` = WebID) in `ep_solid_oidc`. | **Yes, and it matters more.** HedgeDoc 2 reads `userinfo` too (per the comparison); a roster OIDC bridge that issues its own tokens and serves a userinfo endpoint sidesteps this, and the id_token-only rule applies inside the bridge when it talks to CSS. |
| 2 | Registering a confidential client with CSS by hand. | `scripts/register-oidc-client.sh` (dynamic registration at `/.oidc/reg`, `scope: openid webid offline_access`, exact redirect URI). | **Yes**: same script, other redirect URI. |
| 3 | The WebID is a URL; apps want a short username. Etherpad takes any string, HedgeDoc 2 does not (`^[a-zA-Z0-9-_.]{3,64}$`). | Not a problem for Etherpad. | **Bridge issues `preferred_username`** from the roster's `foaf:nick`. |
| 4 | The roster gate: Etherpad's `authorize` does not run on the websocket. | `handleMessage` re-checks the cached roster on every message and disconnects. | The principle carries: **gate every long-lived connection, not only the page load.** In HedgeDoc 2 this means the bridge ending sessions (back-channel logout), or a check at the realtime connection. |
| 5 | Unreadable roster must not mean "open". | `createRoster`: unreadable = deny; bounded stale copy (TTL 60 s + 10 min). | **Yes**, same module. |
| 6 | Etherpad ignores `NO_PROXY` once `https_proxy` is set. | Unset in the process. | Check the equivalent for HedgeDoc's backend. |
| 7 | Plugin install mechanics differ by Etherpad major (pnpm, one `--path` per call). | Sequential installs in the Dockerfile. | No: HedgeDoc has no plugins. |
