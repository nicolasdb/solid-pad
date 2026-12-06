'use strict';
/**
 * Which provider a person signs in with, and whether that provider may vouch for them.
 *
 * Any Solid provider is accepted (multi-issuer, 2026-12-06). That opens two doors, and this file
 * is where both are shut:
 *
 * 1. **A provider can claim any WebID.** Anyone can run a Solid server and have it mint an
 *    id_token whose `webid` is a member's. The id_token's signature only proves which provider
 *    said it. So after the login, the WebID's own profile must name that provider in
 *    `solid:oidcIssuer` (Solid-OIDC §5.1); otherwise deny. The roster does not help here: it lists
 *    exactly the WebID being impersonated. `assertIssuerListed` is that check; never skip it.
 *
 * 2. **The login endpoint makes the server fetch an address a stranger typed** (discovery, then
 *    the provider's token endpoint, then a profile). Without a guard that is SSRF into the
 *    gateway's network (other containers, the pod's own admin ports). `makeGuard` refuses
 *    anything but https on port 443 to a public address; the operator's default issuer is the one
 *    exception (it may be http on localhost for the smoke run). Residual risk: DNS rebinding
 *    between the check and the connection (threat model).
 *
 * Input rules follow solid-kit's src/lib/auth.ts: an identifier with "#" is a WebID (its profile
 * names the provider, no probe); anything else is a provider address. Added here: a missing
 * scheme becomes https://, and a pod address with a path falls back to its origin (the landing
 * says "the address of your pod"). Pure apart from the injected fetch/lookup; tested in
 * issuer.test.js.
 */
const dnsPromises = require('node:dns').promises;
const net = require('node:net');
const {Parser} = require('n3');

const OIDC_ISSUER = 'http://www.w3.org/ns/solid/terms#oidcIssuer';
const MAX_PROFILE_BYTES = 1024 * 1024;

/** An error whose message may be shown to the person signing in (never fetched content). */
class SignInError extends Error {}

const normalizeInput = (raw) => {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) throw new SignInError('No address given.');
  if (s.length > 2048) throw new SignInError('This address is too long.');
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
  let url;
  try { url = new URL(withScheme); } catch (e) { throw new SignInError('This is not an address.'); }
  if (!['https:', 'http:'].includes(url.protocol)) throw new SignInError('Only https:// addresses work here.');
  return url;
};

/** Issuers compare without their trailing slash ("https://pod.example" = "https://pod.example/"). */
const sameIssuer = (a, b) => String(a).replace(/\/+$/, '') === String(b).replace(/\/+$/, '');

const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
  ['64:ff9b::', 96]]) blocked.addSubnet(a, p, 'ipv6');

const isPrivateAddress = (address) => {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return blocked.check(mapped[1], 'ipv4');
  if (net.isIPv4(address)) return blocked.check(address, 'ipv4');
  if (net.isIPv6(address)) return blocked.check(address, 'ipv6');
  return true;
};

/**
 * A check run before every outgoing request. trustedOrigins: the operator's own issuer origin(s),
 * which skip it (configured, not typed by a stranger).
 */
const makeGuard = ({trustedOrigins = [], lookup = (h) => dnsPromises.lookup(h, {all: true})} = {}) =>
  async (urlString) => {
    const url = new URL(urlString);
    if (trustedOrigins.includes(url.origin)) return;
    const refuse = () => { throw new SignInError(`${url.host} is not a public https address.`); };
    if (url.protocol !== 'https:' || (url.port && url.port !== '443') || url.username || url.password) refuse();
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (net.isIP(host) || host === 'localhost' || host.endsWith('.localhost') || !host.includes('.')) refuse();
    let addresses;
    try { addresses = await lookup(host); } catch (e) { throw new SignInError(`${url.host} cannot be found.`); }
    if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) refuse();
  };

/**
 * fetch with the guard before each request, no redirects followed (a redirect could point
 * inside), and a timeout.
 */
const guardedFetch = ({guard, baseFetch = fetch, timeoutMs = 8000}) => async (url, options = {}) => {
  await guard(String(url));
  return baseFetch(url, {...options, redirect: 'manual', signal: options.signal || AbortSignal.timeout(timeoutMs)});
};

/** The issuers a WebID's profile document names for that WebID (other subjects ignored). */
const parseOidcIssuers = (turtle, documentUrl, webId) => {
  const quads = new Parser({baseIRI: documentUrl}).parse(turtle);
  return quads
      .filter((q) => q.subject.value === webId && q.predicate.value === OIDC_ISSUER && q.object.termType === 'NamedNode')
      .map((q) => q.object.value);
};

/** Read a WebID's profile and return the issuers it names. Throws SignInError when unreadable. */
const readIssuers = async (webId, fetchFn) => {
  const documentUrl = webId.split('#')[0];
  let res;
  try {
    res = await fetchFn(documentUrl, {headers: {accept: 'text/turtle'}});
  } catch (e) {
    if (e instanceof SignInError) throw e;
    throw new SignInError('The profile of this WebID cannot be read.');
  }
  if (!res.ok) throw new SignInError(`The profile of this WebID answered ${res.status}.`);
  const text = await res.text();
  if (text.length > MAX_PROFILE_BYTES) throw new SignInError('The profile of this WebID is too large.');
  try {
    return parseOidcIssuers(text, documentUrl, webId);
  } catch (e) {
    throw new SignInError('The profile of this WebID is not readable Turtle.');
  }
};

/**
 * From what the person typed to a provider's configuration. discover(url) returns a
 * configuration or throws; fetchFn reads profiles (both guarded by the caller).
 * Only routes the person: whether that provider may vouch for them is checked after the login.
 */
const resolveIssuer = async (input, {discover, fetchFn}) => {
  const url = normalizeInput(input);
  if (url.hash) {
    const issuers = await readIssuers(url.href, fetchFn);
    if (!issuers.length) throw new SignInError('This WebID\'s profile names no Solid provider (solid:oidcIssuer).');
    return discover(issuers[0]);
  }
  try {
    return await discover(url.href);
  } catch (e) {
    if (e instanceof SignInError) throw e;
    if (url.pathname !== '/' || url.search) {
      try { return await discover(`${url.origin}/`); } catch (e2) { if (e2 instanceof SignInError) throw e2; }
    }
    throw new SignInError(`No Solid provider answers at ${url.host}.`);
  }
};

/** The gate (door 1 above): deny unless the WebID's own profile names the issuer that signed. */
const assertIssuerListed = async (webId, issuer, fetchFn) => {
  const issuers = await readIssuers(webId, fetchFn);
  if (!issuers.some((i) => sameIssuer(i, issuer))) {
    throw new SignInError(`This WebID's profile does not name ${issuer} as its provider.`);
  }
};

/** The pad's Client ID Document (Solid-OIDC §5): the pad is a public client, PKCE, no secret. */
const clientDocument = ({clientId, callbackUrl, baseUrl, name}) => ({
  '@context': ['https://www.w3.org/ns/solid/oidc-context.jsonld'],
  client_id: clientId,
  client_name: name,
  client_uri: baseUrl,
  redirect_uris: [callbackUrl],
  post_logout_redirect_uris: [baseUrl],
  grant_types: ['authorization_code'],
  response_types: ['code'],
  scope: 'openid webid',
  token_endpoint_auth_method: 'none',
});

module.exports = {
  SignInError, normalizeInput, sameIssuer, isPrivateAddress, makeGuard, guardedFetch,
  parseOidcIssuers, readIssuers, resolveIssuer, assertIssuerListed, clientDocument,
};
