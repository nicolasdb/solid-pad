'use strict';
/**
 * Etherpad hooks: the roster gate.
 *
 * WHAT THE SPIKE FOUND (docs/spike.md): Etherpad's `authorize` hook runs on the pad's HTTP request
 * only. The websocket is NOT authorized again; it relies on `padAuthorizations` stored in the
 * session at the first HTTP check. So a removed member who keeps a tab open keeps editing.
 * `handleMessage` runs for every websocket message and may drop it by returning null, so the
 * roster is checked there too (from the cache, so it costs a Set lookup) and the socket is closed.
 */
const {createRoster} = require('./lib/roster');
const {createAgent} = require('./lib/agent');

let roster = null;
let logger = console;

const configure = (s) => {
  if (!s || !s.config_url || !s.agent) {
    logger.error('ep_solid_collective: not configured (config_url, agent); everyone is denied');
    roster = null;
    return;
  }
  const agent = createAgent({
    clientId: s.agent.client_id, clientSecret: s.agent.client_secret, oidcIssuer: s.agent.oidc_issuer,
  });
  roster = createRoster({
    fetch: agent.fetch,
    // The handshake (member's profile says org:memberOf): plain fetch, never the agent's token.
    profileFetch: s.require_handshake === false ? undefined : (url, init) => fetch(url, init),
    configUrl: s.config_url,
    collectiveIri: s.collective_iri,
    ttlMs: (s.ttl_seconds ?? 60) * 1000,
    staleMs: (s.stale_seconds ?? 600) * 1000,
    logger,
  });
};

exports.loadSettings = async (hookName, {settings}) => { configure(settings.ep_solid_collective); };

/** For tests: install a roster directly. */
exports._setRoster = (r) => { roster = r; };

const webIdOf = (session) => session && session.user && session.user.username;

// Pad entry. [true] lets in, [false] refuses; no roster means refuse (fail closed).
exports.authorize = async (hookName, {req}) => {
  const webId = webIdOf(req.session);
  if (!roster || !(await roster.isMember(webId))) {
    logger.info(`ep_solid_collective: refused ${webId || '(nobody)'} on ${req.path}`);
    return [false];
  }
  return [true];
};

// Every websocket message: where a removed member is actually stopped.
exports.handleMessage = async (hookName, {socket}) => {
  const webId = webIdOf(socket.client && socket.client.request && socket.client.request.session);
  if (roster && await roster.isMember(webId)) return undefined;
  logger.info(`ep_solid_collective: dropped a message and disconnected ${webId || '(nobody)'}`);
  try { socket.disconnect(true); } catch (e) { /* already gone */ }
  return null;
};
