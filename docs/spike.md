# Phase 0 spike: what was verified, and what it changed

Run on 2026-12-04 against Community Solid Server 7.3.1 (in a temp dir, `file` storage) and Etherpad 3.3.22, from source, with `ep_openid_connect` 3.0.64 and a throwaway `ep_spike` plugin that logged hook calls. The Docker daemon could be started late in the work; the image was then built and smoke-tested (see the open items).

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

5. **Re-installing a plugin by path keeps the old copy** (same version): `src/plugin_packages/.versions/<name>@<version>` is reused, so edits silently do not run. `scripts/smoke.sh` removes the copies first. Bump the version, or remove the copy, when developing against a long-lived Etherpad.
6. **Toolbar buttons need `data-type="button"`** on the `<li>`, or Etherpad never binds the click (`pad_editbar.ts` `ToolbarItem.bind`). Its icon font has no "save" glyph: the button carries an inline SVG.
7. **CSS 7 writes no `pim:storage` into a new profile**, and `profile/` answers 401 to anyone but the owner, so walking up from the WebID document ends at once. The pod root is found by walking up from the collective's `config.ttl` instead (public, at the pod root). `pim:storage` is still preferred when a profile has it. `lib/podRoot.js`.
8. **Linking a second WebID to a CSS account needs a proof**: the first `POST` answers 400 with a token to write into the WebID document as `solid:oidcIssuerRegistrationToken`, then the second `POST` succeeds (`test/pods/cast.mjs`, `createAgent`).

## Phase 3 decision: Markdown by Turndown, not ep_markdown

Compared on the same pad (a paragraph, a link, a nested bullet list; `scripts/smoke.sh` with `SHOTS`): both turn the list and the link into Markdown. `ep_markdown` pads every paragraph with three blank lines, leaves a stray empty bullet at the end of a list and indents with three spaces; Turndown over Etherpad's own `getHTML` is clean and is one dependency we control (and unit-test). Turndown stays. Not compared: bold and italic in a browser run (the keystrokes did not apply in the test), covered by unit tests on `<strong>`/`<em>`/`<del>` only.

## Not settled

- ~~The Docker image build~~: built and smoke-tested on 2026-12-04 (`IMAGE=solid-pad:dev scripts/smoke.sh`, 10/10 six runs in a row). Needed `--network host` and the proxy build args in the authoring sandbox; the in-container `pnpm install` stalls without them. On a normal host a plain `docker build .` should do (not tried there).
- CSS behaviour **without** the `webid` scope; a provider other than CSS.
