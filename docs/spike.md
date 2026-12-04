# Phase 0 spike: what was verified, and what it changed

Run on 2026-12-04 against Community Solid Server 7.3.1 (in a temp dir, `file` storage) and Etherpad 3.3.22, from source, with `ep_openid_connect` 3.0.64 and a throwaway `ep_spike` plugin that logged hook calls. Docker had no daemon in the authoring environment, so the Dockerfile is written from Etherpad's own and **has not been built** (see the open items).

## Verified

| Question (PLAN §9) | Answer |
|---|---|
| Dynamic client registration on CSS | **Works.** `POST /.oidc/reg` answers 201 with `client_id` and `client_secret`; `scope: "openid webid offline_access"` is accepted; `token_endpoint_auth_method` may be `client_secret_basic` or `client_secret_post`. The consent page shows `client_name` and the client id. Script: `scripts/register-oidc-client.sh`. |
| `webid` scope needed for the claim | The discovery document lists `webid` among the scopes. We request `openid webid`; with it the id_token carries `sub` = `webid` = the WebID (checked). Not checked without the scope. |
| `req.session.user.username` is the WebID | **Yes**, once login works (below). |
| `authorize` on pad HTTP and the websocket | **HTTP only.** `authorize` ran for `/p/<pad>` and `/api/version-status`. The websocket is not authorized again: it relies on `padAuthorizations` stored in the session at the first HTTP check. |
| Where roster removal bites | Without more, only at the next page load. A removed member keeps editing in an open tab. `handleMessage` runs on **every** websocket message, can drop it (return `null`) and sees the session user (`socket.client.request.session.user`). `ep_solid_collective` checks the roster there and disconnects the socket (`test/e2e/gate.mjs`: the open tab of a removed member is cut off). This replaces the Phase 5 "sweep". |
| Colibris CSS variables | In `src/static/skins/colibris/src/general.css` and `pad-variants.css`: `--bg-color --bg-soft-color --border-color --dark-color --light-color --middle-color --super-dark-color --super-light-color --primary-color --text-color --text-soft-color --main-font-family --toolbar-border --etherpad-color --etherpad-color-dark --scrollbar-bg/-thumb/-track --muted-*` and `--warm-green-*`. See Phase 2. |
| Etherpad 3 plugin install | `pnpm run plugins i --path <dir>` links a local plugin into `src/plugin_packages`. **One `--path` per call**, and sequentially: a combined call left one plugin out of `var/installed_plugins.json`. `pnpm run plugins i <name>` installs from npm. |
| Padupdate | `padUpdate` fires once per revision with `pad` and the head revision. |

## Blockers found (each is in `lessons-for-hedgedoc.md`)

1. **`ep_openid_connect` cannot log in against CSS.** It calls the userinfo endpoint after the code exchange; CSS 7's discovery document has none (`authorization server metadata does not contain a valid "as.userinfo_endpoint"`). Fix: our fork `plugins/ep_solid_oidc` reads the verified id_token instead. The plan expected this fork only for multi-issuer in Phase 6; it is needed in v1.
2. **Etherpad 3.3.22 needs Node >= 24** (`Running Etherpad on Node v22 is not supported`). The official image has it; any local run needs it. The plugins only need Node >= 22.
3. **Etherpad sets a global undici `ProxyAgent` from `https_proxy`/`http_proxy` and ignores `NO_PROXY`.** On a host with such a proxy, OIDC discovery against `localhost` fails with "unexpected HTTP response status code". Unset them for the Etherpad process (a VPS normally has none).
4. The Etherpad update check logs a (harmless) error when it cannot reach the network; `updateCheck: false` is set in the rendered settings.

## Not settled

- **ep_markdown vs getHTML + Turndown**: not compared yet; decided in Phase 3 on a representative pad. Default stays Turndown.
- **The Docker image build** and a smoke run of the container.
- CSS behaviour **without** the `webid` scope; a provider other than CSS.
