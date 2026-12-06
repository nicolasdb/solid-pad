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
const {refusalPage, pickLang} = require('./lib/refusal');

let roster = null;
let logger = console;
let baseUrl = null; // the pad's public URL, for the sign-in links on the refusal page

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

exports.loadSettings = async (hookName, {settings}) => {
  baseUrl = (settings.ep_solid_oidc && settings.ep_solid_oidc.base_url) || null;
  configure(settings.ep_solid_collective);
};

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

// A signed-in person the gate refused: say who and why, and how to sign in as someone else
// (lib/refusal.js). Without this Etherpad answers a bare "Forbidden". Not signed in is
// authnFailure's job (ep_solid_oidc), and /admin keeps Etherpad's own answer.
exports.authzFailure = async (hookName, {req, res}) => {
  const webId = webIdOf(req.session);
  if (!webId || !req.path || req.path.startsWith('/admin')) return undefined;
  const why = roster ? await roster.explain(webId) : {status: 'unknown'};
  // Let in between the two checks (the roster just changed): go round again.
  if (why.status === 'member') { res.redirect(303, req.originalUrl || req.url || '/'); return [true]; }
  const base = baseUrl || 'http://localhost/';
  const oidcSession = req.session.ep_solid_oidc || {};
  res.status(403).set('Cache-Control', 'no-store').type('html').send(refusalPage({
    webId, status: why.status, name: why.name,
    issuer: oidcSession.userinfo && oidcSession.userinfo.iss,
    lang: pickLang(req.headers && req.headers['accept-language']),
    loginUrl: new URL('ep_solid_oidc/login', base.endsWith('/') ? base : `${base}/`).pathname,
    logoutUrl: new URL('ep_solid_oidc/logout', base.endsWith('/') ? base : `${base}/`).pathname,
  }));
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
