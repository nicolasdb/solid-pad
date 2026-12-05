'use strict';
// Copied from ep_solid_collective/lib/agent.js (the two plugins share no package; kit ADR 004).
/**
 * The collective's agent: a WebID in the collective's own pod, linked to its account, logging in
 * with client credentials (same flow as solid-css-overlay `mcp-connector/src/auth.js`).
 * The session is created on first use and refreshes its own token.
 *
 * The id and secret act fully as that WebID: they come from the environment through settings,
 * are never logged, and never appear in an error message.
 */
const createAgent = ({clientId, clientSecret, oidcIssuer, loadSession}) => {
  let session = null;
  let loading = null;
  const ensure = async () => {
    if (session) return session;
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
  return {
    fetch: async (url, init) => (await ensure()).fetch(url, init),
    webId: async () => (await ensure()).info.webId,
  };
};

module.exports = {createAgent};
