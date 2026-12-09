'use strict';
/**
 * Which provider a person signs in with, and whether that provider may vouch for them.
 *
 * Any Solid provider is accepted (multi-issuer, 2026-12-06). That opens two doors, and this file
 * is where both are shut:
 *
 * 1. **A provider can claim any WebID.** Anyone can run a Solid server and have it mint an
 *    id_token whose `webid` is a member's. The id_token only proves which provider said it (the
 *    token came from that provider's token endpoint over TLS; its signature is checked too, see
 *    index.js). So after the login, the WebID's own profile must name that provider in
 *    `solid:oidcIssuer` (Solid-OIDC §5.1); otherwise deny. The roster does not help here: it lists
 *    exactly the WebID being impersonated. `assertIssuerListed` is that check; never skip it.
 *    It only holds if "that provider" is really the one at that address: a discovery document may
 *    CLAIM another provider's issuer (found in review, 2026-12-06: openid-client skips its own
 *    issuer check for a URL containing /.well-known/). index.js `configFor` refuses any document
 *    whose issuer is not exactly the address it was fetched for.
 *
 * 2. **The login endpoint makes the server fetch an address a stranger typed** (discovery, then
 *    the provider's token endpoint, then a profile). Without a guard that is SSRF into the
 *    gateway's network (other containers, the pod's own admin ports). `makeGuard` refuses
 *    anything but https on port 443 to a public address; the operator's default issuer is the one
 *    exception, and only when it is http (localhost in the smoke run). The check runs twice: on
 *    the URL before the request, and on the address actually connected to (`safeLookup`, given
 *    to undici's connector), so a name that changes its answer between the two (DNS rebinding)
 *    is still refused. Responses are capped in size and time.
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
  ['198.18.0.0', 15], ['192.0.2.0', 24], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(a, p, 'ipv4');
// IPv6: only global unicast (2000::/3) is allowed, minus what in it is not a plain public host
// (documentation, 6to4, Teredo, ORCHID). Everything else, IPv4-mapped/-compatible forms and
// NAT64 included, is refused rather than listed (review 2026-12-06 found ::7f00:1 and others).
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new net.BlockList();
for (const [a, p] of [['2001:db8::', 32], ['3fff::', 20], ['2002::', 16], ['2001::', 32], ['2001:10::', 28], ['2001:20::', 28]]) {
  blockedV6.addSubnet(a, p, 'ipv6');
}

const isPrivateAddress = (address) => {
  if (net.isIPv4(address)) return blocked.check(address, 'ipv4');
  if (net.isIPv6(address)) return !globalV6.check(address, 'ipv6') || blockedV6.check(address, 'ipv6');
  return true;
};

/**
 * dns.lookup for undici's connector: the address actually connected to must be public. Refuses
 * the whole name if any of its addresses is not.
 */
const safeLookup = (lookup = require('node:dns').lookup) => (hostname, options, callback) => {
  lookup(hostname, {...options, all: true}, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
      return callback(Object.assign(new Error(`${hostname} is not a public address`), {code: 'ENOTPUBLIC'}));
    }
    if (options && options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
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

const MAX_RESPONSE_BYTES = 1024 * 1024;

/** Read a body, refusing more than maxBytes (counted in bytes, while streaming). */
const readCapped = async (res, maxBytes) => {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new SignInError('A provider answered with too much data.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
};

/**
 * fetch with the guard before each request, no redirects followed (a redirect could point
 * inside), our own timeout (openid-client passes its own 30 s signal; ours is the shorter one)
 * and a size cap. The answer is a global Response (openid-client checks instanceof).
 */
const guardedFetch = ({guard, baseFetch = fetch, timeoutMs = 8000, maxBytes = MAX_RESPONSE_BYTES}) => async (url, options = {}) => {
  await guard(String(url));
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  const res = await baseFetch(url, {...options, redirect: 'manual', signal});
  const body = await readCapped(res, maxBytes);
  return new Response([204, 205, 304].includes(res.status) ? null : body, {status: res.status, statusText: res.statusText, headers: res.headers});
};

/** The issuers a WebID's profile document names for that WebID (other subjects ignored). */
const parseOidcIssuers = (turtle, documentUrl, webId) => {
  const quads = new Parser({baseIRI: documentUrl}).parse(turtle);
  return quads
      .filter((q) => q.subject.value === webId && q.predicate.value === OIDC_ISSUER && q.object.termType === 'NamedNode')
      .map((q) => q.object.value);
};

// The name a profile gives itself, for the pad's author name (2026-12-06: authorship followed the
// browser, not the WebID, and showed no name). Self-declared, so only shown, never trusted: one
// line, no control characters, at most 50 characters (Etherpad caps author names too).
const NAME_PREDICATES = ['http://xmlns.com/foaf/0.1/name', 'http://www.w3.org/2006/vcard/ns#fn',
  'https://schema.org/name', 'http://schema.org/name'];
const parseName = (turtle, documentUrl, webId) => {
  const quads = new Parser({baseIRI: documentUrl}).parse(turtle);
  for (const p of NAME_PREDICATES) {
    const q = quads.find((x) => x.subject.value === webId && x.predicate.value === p && x.object.termType === 'Literal');
    if (q) {
      const name = q.object.value.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50);
      if (name) return name;
    }
  }
  return null;
};

/** Read a WebID's profile: the issuers it names, and its name. Throws SignInError when unreadable. */
const readProfile = async (webId, fetchFn) => {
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
  if (Buffer.byteLength(text) > MAX_PROFILE_BYTES) throw new SignInError('The profile of this WebID is too large.');
  try {
    return {issuers: parseOidcIssuers(text, documentUrl, webId), name: parseName(text, documentUrl, webId)};
  } catch (e) {
    throw new SignInError('The profile of this WebID is not readable Turtle.');
  }
};
const readIssuers = async (webId, fetchFn) => (await readProfile(webId, fetchFn)).issuers;

/**
 * From what the person typed to a provider's configuration. discover(url) returns a
 * configuration or throws; fetchFn reads profiles (both guarded by the caller).
 * Only routes the person: whether that provider may vouch for them is checked after the login.
 */
const resolveIssuer = async (input, {discover, fetchFn}) => {
  const url = normalizeInput(input);
  if (url.pathname.includes('/.well-known/')) throw new SignInError('Give the provider\'s address, not a /.well-known/ document.');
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

/**
 * The login_hint to send the provider (OpenID Connect Core 3.1.2.1): the WebID the person asked
 * for. A provider running solid-css-overlay 7.3.0-13 or later ticks it on its consent page in
 * place of the WebID chosen last (solid-kit ADR 016); others ignore it. It is a hint only: it
 * grants nothing, and the callback still checks whoever comes back (assertIssuerListed).
 * From ?login_hint= when it is an http(s) URL without credentials, else from what was typed when
 * that is a WebID (it has a '#', as in resolveIssuer). Anything else: no hint.
 */
const MAX_HINT_LENGTH = 512;
const loginHintFor = (hint, typed) => {
  const asUrl = (s) => {
    if (typeof s !== 'string' || !s.trim() || s.length > MAX_HINT_LENGTH) return null;
    try {
      const url = normalizeInput(s);
      return url.username || url.password ? null : url;
    } catch (e) { return null; }
  };
  const given = asUrl(hint);
  if (given) return given.href;
  const webId = asUrl(typed);
  return webId && webId.hash ? webId.href : null;
};

/** The gate (door 1 above): deny unless the WebID's own profile names the issuer that signed. */
const assertIssuerListed = async (webId, issuer, fetchFn) => {
  const {issuers, name} = await readProfile(webId, fetchFn);
  if (!issuers.some((i) => sameIssuer(i, issuer))) {
    throw new SignInError(`This WebID's profile does not name ${issuer} as its provider.`);
  }
  return {name}; // the same read gives the author name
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
  parseName, readProfile,
  SignInError, normalizeInput, sameIssuer, isPrivateAddress, safeLookup, makeGuard, guardedFetch, readCapped,
  parseOidcIssuers, readIssuers, resolveIssuer, assertIssuerListed, clientDocument, loginHintFor,
};
