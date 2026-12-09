'use strict';
// Copied from ep_solid_collective/lib/agent.js (the two plugins share no package; kit ADR 004, superseded by ADR 015, but solid-kit-core has no agent sign-in yet).
/**
 * The collective's agent: a WebID in the collective's own pod, linked to its account, logging in
 * with client credentials (same flow as solid-css-overlay `mcp-connector/src/auth.js`).
 *
 * WHAT BROKE ON THE FIRST DEPLOYMENT (OpenFab, 2026-12-05): a client-credentials login gets NO
 * refresh token, so the session simply ends when its access token does. The pad kept using the
 * dead session; after about twenty minutes every roster read answered 401 and every member was
 * refused ("roster unreadable ... denying everyone"). So: sign in again shortly before the
 * expiry the session reports, and once more on a 401 (a token deleted or cut short server-side).
 * The mcp-connector does the same ("re-authenticate once on 401").
 *
 * The id and secret act fully as that WebID: they come from the environment through settings,
 * are never logged, and never appear in an error message.
 */
const MARGIN_MS = 30_000; // sign in again this long before the reported expiry

const createAgent = ({clientId, clientSecret, oidcIssuer, loadSession, now = Date.now}) => {
  let session = null;
  let loading = null;

  const usable = (s) => s.info.isLoggedIn &&
    !(typeof s.info.expirationDate === 'number' && s.info.expirationDate - MARGIN_MS <= now());

  const login = () => {
    loading ??= (async () => {
      const {Session} = loadSession ? {Session: loadSession} : require('@inrupt/solid-client-authn-node');
      const s = new Session();
      await s.login({clientId, clientSecret, oidcIssuer});
      if (!s.info.isLoggedIn) throw new Error('the collective agent could not sign in (check its credentials)');
      session = s;
      return s;
    })().finally(() => { loading = null; });
    return loading;
  };

  const ensure = async () => (session && usable(session) ? session : login());

  return {
    fetch: async (url, init) => {
      const s = await ensure();
      const res = await s.fetch(url, init);
      if (res.status !== 401) return res;
      // Once, never in a loop: a second 401 is a real refusal (or a deleted token) and goes back.
      if (session === s) session = null;
      return (await ensure()).fetch(url, init);
    },
    webId: async () => (await ensure()).info.webId,
  };
};

module.exports = {createAgent};
