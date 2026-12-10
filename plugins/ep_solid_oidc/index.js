'use strict';

const Ajv = require('ajv/dist/jtd');
const fs = require('fs');
const undici = require('undici');
const {URL} = require('url');
const issuerLib = require('./lib/issuer');
const {SignInError} = issuerLib;

let logger = {};
for (const level of ['debug', 'info', 'warn', 'error']) {
  logger[level] = console[level].bind(console, 'ep_solid_oidc:');
}
const defaultSettings = {
  prohibited_usernames: ['admin', 'guest'],
  scope: ['openid'],
  user_properties: {},
};
let settings;
// Ready once settings are valid. Provider configurations are discovered per issuer, on first use,
// and cached (bounded: an unauthenticated endpoint must not grow memory without limit).
let ready = false;
// The default provider's configuration lives apart from the cache: nothing a stranger types can
// evict or replace it (review 2026-12-06: a forged discovery document overwrote it).
let defaultConfig = null; // {config, at}
const configs = new Map(); // exact issuer URL (href) -> {config, at}, other providers only
const CONFIG_TTL_MS = 60 * 60 * 1000;
const MAX_CONFIGS = 50;
const TIMEOUT_S = 8;
let guardedFetchFn = null;
let publicFetchForTesting = null;
// Sign-ins being resolved at once: /login is unauthenticated and each one fetches up to three
// documents from addresses a stranger chose.
let resolving = 0;
const MAX_RESOLVING = 20;
const defaultHref = () => new URL(settings.issuer).href;
// For log lines: never a raw value from outside (newlines would forge log entries).
const q = (v) => JSON.stringify(String(v).slice(0, 300));
// openid-client@6 is ESM-only, so it must be loaded with a dynamic import from
// this CommonJS module. The reference is cached after the first call.
let oidc = null;
const loadOidc = async () => {
  if (oidc == null) oidc = await import('openid-client');
  return oidc;
};

const validSettings = new Ajv().compile({
  properties: {
    base_url: {type: 'string'},
    // The default provider: used when the sign-in names none (and trusted by the fetch guard).
    issuer: {type: 'string'},
  },
  optionalProperties: {
    // A client registered at the default provider (the one-issuer setup before 2026-12-06).
    // Optional: without it the pad identifies itself everywhere with its Client ID Document.
    client_id: {type: 'string'},
    client_secret: {type: 'string'},
    // The name providers show on their consent page (the Client ID Document's client_name).
    client_name: {type: 'string'},
    // Where a signed-out visitor is sent (a path on the pad's origin, e.g. "/signin"), when the
    // gateway serves the instance's landing there. Unset: straight to the default provider.
    landing_path: {type: 'string'},
    // Path to a PEM-encoded certificate authority bundle (or the PEM
    // content itself, recognised by a leading `-----BEGIN`). Used to verify
    // TLS connections to identity providers that present a certificate
    // signed by a private/internal CA. Operators who control the Node
    // process can equivalently set NODE_EXTRA_CA_CERTS — this option is for
    // settings.json-driven deployments where touching the Node startup
    // command isn't an option.
    ca: {type: 'string'},
    prohibited_usernames: {elements: {type: 'string'}},
    scope: {elements: {type: 'string'}},
    token_endpoint_auth_method: {enum: ['client_secret_basic', 'client_secret_post']},
    user_properties: {values: {
      optionalProperties: {
        claim: {type: 'string'},
        // `role` looks the named string up inside the `roles` claim's array
        // value. Used by IdPs like Azure/Entra that surface role assignments
        // via a single `roles` array claim instead of a dedicated claim per
        // property. Set the property to `true` when the role is present.
        role: {type: 'string'},
        // `default` is assigned verbatim to `req.session.user[propName]`,
        // so any JSON value (boolean for is_admin/readOnly/canCreate,
        // number, string, …) is fine. Use the JTD empty form so we don't
        // reject non-string defaults (#100).
        default: {},
      },
      nullable: true,
    }},
  },
});

const ep = (endpoint) => `/ep_solid_oidc/${endpoint}`;
// The remembered-accounts browser script, read once (lib/accounts.js; served at ep('accounts.js')).
const ACCOUNTS_JS = fs.readFileSync(require('path').join(__dirname, 'lib', 'accounts.js'), 'utf8');
// Etherpad's session cookie (`${settings.cookie.prefix}express_sid`), cleared on sign-out.
let sessionCookie = 'express_sid';
const endpointUrl = (endpoint) => new URL(ep(endpoint).substr(1), settings.base_url).toString();

const callbackUrlFromRequest = (req) => {
  const callbackUrl = new URL(endpointUrl('callback'));
  const requestUrl = new URL(req.originalUrl || req.url, settings.base_url);
  for (const [key, value] of requestUrl.searchParams) {
    callbackUrl.searchParams.append(key, value);
  }
  return callbackUrl;
};

// The WebID is the Etherpad username. CSS 7 sets `sub` and `webid` to the same value; another
// provider may not, so `webid` is the one that counts and `sub` is only a fallback when it is
// itself an http(s) URL. Pure; exported for unit testing.
const identityFromClaims = (claims) => {
  if (claims == null || typeof claims !== 'object') throw new Error('missing id_token claims');
  const webid = claims.webid != null ? claims.webid : claims.sub;
  let url;
  try { url = new URL(webid); } catch (e) { throw new Error('invalid webid claim'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('invalid webid claim');
  if (settings.prohibited_usernames.includes(webid)) throw new Error('invalid webid claim');
  return {...claims, sub: webid, webid};
};

const isHttp = (urlString) => {
  try {
    return new URL(urlString).protocol === 'http:';
  } catch (e) {
    return false;
  }
};

// Load a CA bundle from either a path or an inline PEM string. Returns the
// PEM content as a string, or `null` for an empty/missing setting.
// Exported for unit testing.
const loadCaBundle = (caSetting) => {
  if (typeof caSetting !== 'string' || !caSetting) return null;
  if (caSetting.startsWith('-----BEGIN ')) return caSetting;
  return fs.readFileSync(caSetting, 'utf8');
};

// Build a `fetch` implementation that trusts the given PEM-encoded CA
// bundle, suitable for assigning to `config[oidc.customFetch]`. Each call
// creates a single shared undici dispatcher so HTTP connections to the IdP
// can be reused across discovery, token-exchange, and userinfo calls.
const buildCustomFetch = (caBundle) => {
  const dispatcher = new undici.Agent({connect: {ca: caBundle}});
  return (url, options) => undici.fetch(url, {...options, dispatcher});
};

// Pick the token endpoint auth method to use, given the IdP's advertised
// `token_endpoint_auth_methods_supported` and any explicit override from
// settings. Pure; exported for unit testing.
//
// Preference order when no override is set:
//   1. `client_secret_post` if the IdP advertises it (matches openid-client@6's
//      own default and works with every public IdP we've tested — notably
//      GitLab.com, which rejects `client_secret_basic` at the token endpoint
//      even though it lists it in discovery).
//   2. `client_secret_basic` if the IdP advertises only that.
//   3. `client_secret_basic` if the IdP advertises nothing we recognise (RFC
//      8414 §2 says the absence of the field defaults to `client_secret_basic`).
const pickAuthMethod = (supported, override) => {
  if (override) return override;
  if (Array.isArray(supported)) {
    if (supported.includes('client_secret_post')) return 'client_secret_post';
    if (supported.includes('client_secret_basic')) return 'client_secret_basic';
  }
  return 'client_secret_basic';
};

const clientAuthFor = (method, secret) => {
  switch (method) {
    case 'client_secret_basic':
      // eslint-disable-next-line new-cap
      return oidc.ClientSecretBasic(secret);
    case 'client_secret_post':
      // eslint-disable-next-line new-cap
      return oidc.ClientSecretPost(secret);
    default:
      throw new Error(`Unsupported token endpoint auth method: ${method}`);
  }
};

const clientIdUrl = () => endpointUrl('client.jsonld');

// Which client the pad is at a given provider. The default provider keeps the registered client
// if the instance has one (OIDC_CLIENT_ID/SECRET); everywhere else the pad is a public client
// named by its Client ID Document, with PKCE and no secret (Solid-OIDC §5). All three providers
// we run advertise token_endpoint_auth_methods_supported "none" (checked 2026-12-06).
// "Default" means discovered FROM settings.issuer, never "claims to be it" in its metadata: the
// secret must never be sent to a token endpoint a stranger's document names.
const clientFor = (serverMetadata, isDefault) => {
  if (isDefault && settings.client_id && settings.client_secret) {
    const method = pickAuthMethod(serverMetadata.token_endpoint_auth_methods_supported,
        settings.token_endpoint_auth_method);
    return {clientId: settings.client_id, clientAuth: clientAuthFor(method, settings.client_secret), method};
  }
  // eslint-disable-next-line new-cap
  return {clientId: clientIdUrl(), clientAuth: oidc.None(), method: 'none (Client ID Document)'};
};

// Discovery for one issuer, through the guarded fetch: discovery itself, and later the token
// endpoint and keys the provider names, are requests to addresses a stranger chose.
//
// The document must say it IS the provider at this address: its `issuer` equal to the URL it was
// fetched for, exactly. openid-client does not check that for a URL containing /.well-known/
// (nor for a few Microsoft hosts): a forged document could otherwise claim pod.syntonie.be's
// issuer, point the token endpoint at its own server, mint an id_token with `iss` =
// pod.syntonie.be and a member's WebID, and pass the profile check (the member's profile does
// name pod.syntonie.be). Found by review with a working proof of concept, 2026-12-06.
const configFor = async (issuerUrl) => {
  const url = new URL(issuerUrl);
  if (url.search || url.hash) throw new SignInError('A provider address has no query or fragment.');
  if (url.pathname.includes('/.well-known/')) throw new SignInError('A provider address is not a /.well-known/ document.');
  const key = url.href;
  const isDefault = key === defaultHref();
  const hit = isDefault ? defaultConfig : configs.get(key);
  if (hit && Date.now() - hit.at < CONFIG_TTL_MS) return hit.config;
  const options = {[oidc.customFetch]: guardedFetchFn, timeout: TIMEOUT_S};
  // openid-client@6 rejects http:// issuers; the guard only lets http through for the
  // operator's default issuer when it is http (localhost in the smoke run).
  if (url.protocol === 'http:') options.execute = [oidc.allowInsecureRequests];
  const probe = await oidc.discovery(url, 'probe', undefined, undefined, options);
  const discovered = probe.serverMetadata();
  let claimed;
  try { claimed = new URL(discovered.issuer).href; } catch (e) { claimed = null; }
  if (claimed !== key) {
    logger.warn(`Refused provider ${q(key)}: its document claims issuer ${q(discovered.issuer)}.`);
    throw new SignInError('This provider\'s configuration names another provider.');
  }
  // Every provider we accept must say which issuer answered the authorization request (RFC 9207):
  // without `iss` in the callback, a provider could relay another one's code (mix-up). The
  // default provider keeps what it advertises (CSS 7 sends it).
  const serverMetadata = isDefault ? discovered : {...discovered, authorization_response_iss_parameter_supported: true};
  const {clientId, clientAuth, method} = clientFor(serverMetadata, isDefault);
  const config = new oidc.Configuration(serverMetadata, clientId, undefined, clientAuth);
  config[oidc.customFetch] = guardedFetchFn;
  config.timeout = TIMEOUT_S;
  if (isHttp(serverMetadata.issuer)) oidc.allowInsecureRequests(config);
  // Check the id_token's signature against the provider's keys (openid-client v6 does not by
  // default: it trusts the TLS channel to the token endpoint). The key fetch goes through the
  // guarded fetch like everything else.
  // Fail closed: an openid-client without this function would silently skip the check.
  if (typeof oidc.enableNonRepudiationChecks !== 'function') throw new Error('openid-client cannot check id_token signatures');
  oidc.enableNonRepudiationChecks(config);
  const entry = {config, at: Date.now()};
  if (isDefault) {
    defaultConfig = entry;
  } else {
    configs.delete(key);
    if (configs.size >= MAX_CONFIGS) configs.delete(configs.keys().next().value);
    configs.set(key, entry);
  }
  logger.info(`Provider ${q(key)}: client ${q(clientId)}, token endpoint auth ${method}.`);
  return config;
};

const sameOrigin = (u) => {
  try { return u != null && new URL(u).origin === new URL(settings.base_url).origin; } catch (e) { return false; }
};

// A short page for a sign-in that cannot go on. Only our own message (never fetched content).
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
// Its way out is the landing, through sign-out: the session (and its cookie) made by /login is
// dropped, so / shows the landing and its provider field again. It used to offer "Sign in with
// the default provider", which, the provider remembering a WebID, signed the person straight back
// in as the account they were trying to leave (2026-12-06).
const PAGE_WORDS = {
  fr: {title: 'La connexion n\'a pas abouti', back: 'Retour à l\'accueil'},
  en: {title: 'Sign-in did not go through', back: 'Back to the start page'},
  nl: {title: 'Aanmelden is niet gelukt', back: 'Terug naar de startpagina'},
};
const langOf = (req) => {
  const header = req && req.headers && req.headers['accept-language'];
  for (const part of String(header || '').split(',')) {
    const tag = part.trim().slice(0, 2).toLowerCase();
    if (PAGE_WORDS[tag]) return tag;
  }
  return 'fr';
};
const signInPage = (res, status, message, req) => {
  const lang = langOf(req);
  const w = PAGE_WORDS[lang];
  res.status(status).type('html').send(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${w.title}</title><body style="font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;line-height:1.5">
<h1 style="font-size:1.3rem">${w.title}</h1><p>${esc(message)}</p>
<p><a href="${esc(endpointUrl('logout'))}">${w.back}</a></p></body></html>`);
};

// Back to the landing with nothing left of this attempt: the session and its cookie go.
// With a landing at a path (LANDING_PATH), go there directly. This went to base_url, i.e. /, before
// (2026-12-07, pad.mapsofmaking.org, LANDING_PATH=/signin, no landing at / on that gateway): / went to
// Etherpad, authnFailure sent it on to /signin, and ?switch=1 was lost on the way, so "Changer de
// compte" signed the refused WebID straight back in. Without a landing path, base_url as before: the
// OpenFab gateway serves the landing at / to a browser without the cookie.
const backToLanding = (req, res, query = '') => {
  const done = () => {
    const landing = landingUrl();
    res.clearCookie(sessionCookie, {path: '/'});
    res.redirect(303, landing != null ? `${landing.origin}${landing.pathname}${query}` : `${settings.base_url}${query}`);
  };
  if (req.session && typeof req.session.destroy === 'function') req.session.destroy(done); else done();
};

exports.init_ep_solid_oidc = async (hookName, {logger: l}) => {
  if (l != null) logger = l;
  await loadOidc();
};

exports.loadSettings = async (hookName, {settings: {ep_solid_oidc: s = {}, cookie = {}}}) => {
  ready = false;
  sessionCookie = `${cookie.prefix || ''}express_sid`;
  configs.clear();
  defaultConfig = null;
  settings = null;
  await loadOidc();
  if (!validSettings(s)) {
    logger.error('Invalid settings. Detailed validation errors:', validSettings.errors);
    return;
  }
  if ('username' in (s.user_properties || {})) {
    logger.error('ep_solid_oidc.user_properties.username must not be set');
    return;
  }
  settings = {
    ...defaultSettings,
    ...s,
    user_properties: {
      ...s.user_properties,
      // The username property must always match the key used in settings.users.
      username: {claim: 'webid'},
    },
  };
  // Make sure base_url ends with '/' so that relative URLs are appended:
  if (!settings.base_url.endsWith('/')) settings.base_url += '/';
  // A path on the pad's own origin only: "//x" or "/\\x" would resolve to another site.
  if (settings.landing_path != null && !(/^\/(?![\/\\])/.test(settings.landing_path) &&
      sameOrigin(new URL(settings.landing_path, settings.base_url).toString()))) {
    logger.error('ep_solid_oidc.landing_path must be a path on the pad, starting with one "/"; ignored.');
    delete settings.landing_path;
  }
  logger.debug('Settings:', {...settings, client_secret: '********'});
  const caBundle = loadCaBundle(settings.ca);
  // Requests to strangers' addresses connect only to public addresses (checked again at connect
  // time: DNS rebinding). The default provider is trusted only when it is http, i.e. a local
  // test setup; an https default goes through the same guard as everyone.
  const defaultOrigin = new URL(settings.issuer).origin;
  const trustedOrigins = defaultOrigin.startsWith('http:') ? [defaultOrigin] : [];
  // A custom CA (settings.ca) replaces Node's trust store, so it is used for the default provider
  // only: with it everywhere, every public provider would fail TLS.
  const publicDispatcher = new undici.Agent({connect: {lookup: issuerLib.safeLookup()}});
  const defaultDispatcher = caBundle ? new undici.Agent({connect: {lookup: issuerLib.safeLookup(), ca: caBundle}}) : publicDispatcher;
  const publicFetch = publicFetchForTesting || ((u, o) => undici.fetch(u, {...o,
    dispatcher: new URL(String(u)).origin === defaultOrigin ? defaultDispatcher : publicDispatcher}));
  const trustedFetch = caBundle ? buildCustomFetch(caBundle) : fetch;
  guardedFetchFn = issuerLib.guardedFetch({
    guard: issuerLib.makeGuard({trustedOrigins}),
    baseFetch: (u, o) => (trustedOrigins.includes(new URL(String(u)).origin) ? trustedFetch(u, o) : publicFetch(u, o)),
  });
  ready = true;
  // Warm the default provider; a failure here is retried at the first sign-in.
  try { await configFor(settings.issuer); } catch (err) { logger.warn(`Default provider not reachable yet: ${q(err.message)}`); }
};

exports.expressCreateServer = (hookName, {app}) => {
  logger.debug('Configuring auth routes');
  app.get(ep('callback'), async (req, res, next) => {
    // This handler MUST NOT redirect to a page that requires authentication if there is a problem,
    // otherwise the user could be caught in an infinite redirect loop.
    try {
      logger.debug(`Processing ${req.url}`);
      if (!ready) {
        logger.warn('Not configured; ignoring request.');
        return next();
      }
      const oidcSession = req.session.ep_solid_oidc || {};
      // The provider sent the person back with an error instead of a code. "access_denied" is
      // Cancel on its consent page (someone who picked the wrong provider): back to the landing,
      // not an error. Anything else: say so, with the way back. Used to be a bare 500 (2026-12-06).
      const query = new URL(req.originalUrl || req.url, 'http://pad.invalid').searchParams;
      if (query.has('error')) {
        const error = query.get('error').slice(0, 80);
        logger.info(`Sign-in ended at the provider: ${q(error)}`);
        if (error === 'access_denied') return backToLanding(req, res);
        delete oidcSession.callbackChecks;
        return signInPage(res, 400, `The provider answered: ${error}.`, req);
      }
      // No sign-in under way in this session (a callback opened twice, the back button, a session
      // that expired at the provider's page): start again from the landing rather than a 500.
      if (oidcSession.callbackChecks == null) {
        logger.info('Callback without a sign-in under way; back to the landing.');
        return backToLanding(req, res);
      }
      // The callback fetches from the chosen provider too (token, keys, profile): it shares the
      // limit on sign-ins being resolved, except at the default provider (review 2026-12-06).
      const counted = !!oidcSession.callbackChecks.issuer && oidcSession.callbackChecks.issuer !== defaultHref();
      if (counted && resolving >= MAX_RESOLVING) return signInPage(res, 503, 'Too many sign-ins at once. Try again in a moment.', req);
      if (counted) resolving += 1;
      try {
      // The provider is the one this session chose at /login, never one named by the callback's
      // query: openid-client then checks the response's `iss` (RFC 9207) against it, which is
      // what stops a mix-up between providers.
      const config = await configFor(oidcSession.callbackChecks.issuer || settings.issuer);
      const tokens = await oidc.authorizationCodeGrant(config, callbackUrlFromRequest(req), {
        expectedNonce: oidcSession.callbackChecks.nonce,
        expectedState: oidcSession.callbackChecks.state,
        pkceCodeVerifier: oidcSession.callbackChecks.code_verifier,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      // The identity comes from the id_token, never from a userinfo call: Community Solid Server 7
      // has no userinfo endpoint (found in the spike, docs/spike.md), and openid-client throws on
      // the missing metadata. authorizationCodeGrant checked its issuer, audience, nonce and
      // expiry, and its signature (enableNonRepudiationChecks in configFor; openid-client v6 does
      // not check signatures by default, review 2026-12-06).
      const identity = identityFromClaims(tokens.claims());
      // Only what the pad needs is kept: claims now come from any provider, unbounded.
      const userinfo = {sub: identity.webid, webid: identity.webid, iss: claims.iss, name: null};
      // The gate for every provider, the default one included: the WebID's own profile must name
      // the issuer that signed (lib/issuer.js, door 1). Before anything is stored, and before the
      // roster's memberOf fetch could be steered by an unchecked WebID.
      try {
        ({name: userinfo.name} = await issuerLib.assertIssuerListed(userinfo.webid, claims.iss, guardedFetchFn));
      } catch (err) {
        logger.warn(`Refused ${q(userinfo.webid)} from ${q(claims.iss)}: ${q(err.message)}`);
        delete oidcSession.callbackChecks;
        return signInPage(res, 403, err instanceof SignInError ? err.message : 'The provider could not be checked.', req);
      }
      // The user has successfully authenticated, but don't set req.session.user here -- do it in
      // the authenticate hook so that Etherpad can log the authentication success. However, DO "log
      // out" the previous user to force the authenticate hook to run in case the user was already
      // authenticated as someone else.
      delete req.session.user;
      // userinfo should not be stored in req.session until after all checks have passed. (Otherwise
      // it would be too easy to accidentally introduce a vulnerability.)
      oidcSession.userinfo = userinfo;
      res.redirect(303, sameOrigin(oidcSession.next) ? oidcSession.next : settings.base_url);
      // Defer deletion of state until success so that the user can reload the page to retry after a
      // transient backchannel failure.
      delete oidcSession.callbackChecks;
      delete oidcSession.next;
      } finally {
        if (counted) resolving -= 1;
      }
    } catch (err) {
      return next(err);
    }
  });
  app.get(ep('login'), async (req, res, next) => {
    try {
      logger.debug(`Processing ${req.url}`);
      if (!ready) {
        logger.warn('Not configured; ignoring request.');
        return next();
      }
      if (req.session.ep_solid_oidc == null) req.session.ep_solid_oidc = {};
      const oidcSession = req.session.ep_solid_oidc;
      // ?issuer= is what the person typed on the landing: a provider, a pod address or a WebID.
      // Without it, the default provider (and the behaviour before multi-issuer).
      let config;
      if (req.query.issuer && resolving >= MAX_RESOLVING) {
        return signInPage(res, 503, 'Too many sign-ins at once. Try again in a moment.', req);
      }
      try {
        resolving += req.query.issuer ? 1 : 0;
        config = req.query.issuer
          ? await issuerLib.resolveIssuer(String(req.query.issuer), {discover: configFor, fetchFn: guardedFetchFn})
          : await configFor(settings.issuer);
      } catch (err) {
        logger.info(`Sign-in could not start (${q(req.query.issuer || 'default')}): ${q(err.message)}`);
        return signInPage(res, 400, err instanceof SignInError ? err.message : 'No Solid provider answers at this address.', req);
      } finally {
        resolving -= req.query.issuer ? 1 : 0;
      }
      const loginHint = issuerLib.loginHintFor(req.query.login_hint, req.query.issuer);
      const code_verifier = oidc.randomPKCECodeVerifier(); // RFC7636
      const code_challenge = await oidc.calculatePKCECodeChallenge(code_verifier);
      const nonce = oidc.randomNonce();
      const state = oidc.randomState();
      oidcSession.callbackChecks = {nonce, state, code_verifier, issuer: config.serverMetadata().issuer};
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: endpointUrl('callback'),
        scope: settings.scope.join(' '),
        nonce,
        state,
        code_challenge,
        code_challenge_method: 'S256',
        // The refusal page's "switch account" asks the provider to show its WebID choice again:
        // CSS remembers the last choice ("Let this app stay signed in") and would reuse it.
        ...(['consent', 'login'].includes(req.query.prompt) ? {prompt: req.query.prompt} : {}),
        // The WebID asked for, so the provider's consent page ticks it rather than the one chosen
        // last (lib/issuer.js loginHintFor; solid-kit ADR 016). Before 2026-12-09 a member who
        // typed their second WebID was shown the first one ticked and had to notice.
        ...(loginHint ? {login_hint: loginHint} : {}),
      });
      res.redirect(303, url.toString());
    } catch (err) {
      return next(err);
    }
  });
  // The Client ID Document: providers fetch it to learn who the pad is (name, callback). Public by
  // design; preAuthorize lets everything under /ep_solid_oidc/ through.
  app.get(ep('client.jsonld'), (req, res, next) => {
    if (!ready) return next();
    res.type('application/ld+json').set('Cache-Control', 'public, max-age=300').send(JSON.stringify(
        issuerLib.clientDocument({
          clientId: clientIdUrl(),
          callbackUrl: endpointUrl('callback'),
          baseUrl: settings.base_url,
          name: settings.client_name || 'Pad',
        }), null, 2));
  });
  // Remembered accounts (lib/accounts.js, slice 2): one browser script, loaded by the account chip and
  // by the landings, signed in or not (preAuthorize lets /ep_solid_oidc/* through). no-cache: a
  // fix must reach a returning browser at once; it is small and answers 304 when unchanged.
  app.get(ep('accounts.js'), (req, res, next) => {
    if (!ready) return next();
    res.type('application/javascript').set('Cache-Control', 'no-cache').send(ACCOUNTS_JS);
  });
  app.get(ep('logout'), (req, res, next) => {
    logger.debug(`Processing ${req.url}`);
    if (!ready) {
      logger.warn('Not configured; ignoring request.');
      return next();
    }
    // Clear the cookie too: the gateway serves the landing at / only to a browser without it
    // (deploy/openfab/pad-openfab.caddy); with it left behind, / went back to Etherpad, which sent
    // the person straight to the default provider and, the choice being remembered there, back in.
    // ?switch=1: the landing then signs in with prompt=consent, so the provider asks which WebID
    // instead of reusing the remembered one. Always, not only for the refusal page's "Changer de
    // compte" (its link still says ?switch=1): a plain "Sign out" left the provider's remembered
    // choice ("Let this app stay signed in") in place, and signing in again came back as the same
    // WebID with no choice (2026-12-07: "si je sign-out, je quitte l'app, mais je ne repasse pas
    // par la sélection de WebID").
    backToLanding(req, res, '?switch=1');
  });
};

exports.authenticate = (hookName, {req, res, users}) => {
  if (!ready) return;
  logger.debug('authenticate hook for', req.url);
  const {ep_solid_oidc: {userinfo} = {}} = req.session;
  if (userinfo == null) { // Nullish means the user isn't authenticated.
    // Out of an abundance of caution, clear out the old state, nonce, and userinfo (if present) to
    // force regeneration.
    delete req.session.ep_solid_oidc;
    // Authn failed. Let another plugin try to authenticate the user.
    return;
  }
  // Successfully authenticated.
  logger.info(`Successfully authenticated ${q(userinfo.webid)} (provider ${q(userinfo.iss)}).`);
  req.session.user = users[userinfo.webid];
  if (req.session.user == null) req.session.user = users[userinfo.webid] = {};
  for (const [propName, descriptor] of Object.entries(settings.user_properties)) {
    if (descriptor == null) {
      delete req.session.user[propName];
    } else if (descriptor.claim != null && descriptor.claim in userinfo) {
      req.session.user[propName] = userinfo[descriptor.claim];
    } else if (descriptor.role != null && Array.isArray(userinfo.roles) &&
               userinfo.roles.includes(descriptor.role)) {
      // Boolean `true` (not the string `"true"`) so that the value works
      // directly with Etherpad's is_admin/readOnly/canCreate checks.
      req.session.user[propName] = true;
    } else if ('default' in descriptor && !(propName in req.session.user)) {
      req.session.user[propName] = descriptor.default;
    }
  }
  logger.debug('User properties:', req.session.user);
  return true;
};

exports.authnFailure = (hookName, {req, res}) => {
  if (!ready) return;
  // Normally the user is redirected to the login page which would then redirect the user back once
  // authenticated. For non-GET requests, send a 401 instead because users can't be redirected back.
  // Also send a 401 if an Authorization header is present to facilitate API error handling.
  //
  // 401 is the status that most closely matches the desired semantics. However, RFC7235 section
  // 3.1 says, "The server generating a 401 response MUST send a WWW-Authenticate header field
  // containing at least one challenge applicable to the target resource." Etherpad uses a token
  // (signed session identifier) transmitted via cookie for authentication, but there is no
  // standard authentication scheme name for that. So we use a non-standard name here.
  //
  // We could theoretically implement Bearer authorization (RFC6750), but it's unclear to me how
  // to do this correctly and securely:
  //   * The userinfo endpoint is meant for the OAuth client, not the resource server, so it
  //     shouldn't be used to look up claims.
  //   * In general, access tokens might be opaque (not JWTs) so we can't get claims by parsing
  //     them.
  //   * The token introspection endpoint should return scope and subject (I think?), but probably
  //     not claims.
  //   * If claims can't be used to convey access level, how is it conveyed? Scope? Resource
  //     indicators (RFC8707)?
  //   * How is intended audience checked? Or is introspection guaranteed to do that for us?
  //   * Should tokens be limited to a particular pad?
  //   * Bearer tokens are only meant to convey authorization; authentication is handled by the
  //     authorization server. Should Bearer tokens be processed during the authorize hook?
  //   * How should bearer authentication interact with authorization plugins?
  //   * How should bearer authentication interact with plugins that add new endpoints?
  //   * Would we have to implement our own OAuth server to issue access tokens?
  res.header('WWW-Authenticate', 'Etherpad');
  if (!['GET', 'HEAD'].includes(req.method) || req.headers.authorization) {
    res.status(401).end();
    return true;
  }
  if (req.session.ep_solid_oidc == null) req.session.ep_solid_oidc = {};
  // Only a page of this pad: "//evil.example/" would otherwise resolve to another site (review
  // 2026-12-06; the callback checks again before redirecting).
  const next = new URL(req.url.slice(1), settings.base_url);
  req.session.ep_solid_oidc.next = sameOrigin(next.toString()) ? next.toString() : settings.base_url;
  // Signed out, with a landing: send the person there, not to the default provider. The gateway
  // serves the landing at / only to a browser WITHOUT the session cookie, so in three cases a
  // person was sent to the default provider's sign-in instead of the provider field (2026-12-06): a session
  // expired but its cookie still there; a sign-in abandoned at the provider (/login had already set
  // the cookie), then back to /; a shared /p/… link opened with no session. A member of another
  // provider could not get out of that. The session (and `next`, the page asked for) is kept: the
  // landing's form goes to /login in the same session, and the callback brings the person back to
  // that page. If the landing path ever reaches Etherpad (the gateway does not serve it), fall back
  // to the default provider rather than redirect to it again forever.
  const landing = landingUrl();
  if (landing != null && pathOf(req) !== landing.pathname) {
    res.redirect(303, landing.toString());
    return true;
  }
  res.redirect(303, endpointUrl('login'));
  return true;
};

const landingUrl = () => (settings && settings.landing_path ? new URL(settings.landing_path, settings.base_url) : null);
const pathOf = (req) => {
  try { return new URL(req.originalUrl || req.url, settings.base_url).pathname; } catch (e) { return null; }
};

exports.preAuthorize = (hookName, {req}) => {
  if (!ready) return;
  if (req.path.startsWith(ep(''))) return true;
  return;
};

exports.exportedForTestingOnly = {
  identityFromClaims,
  setSettingsForTesting: (s) => { settings = s; },
  setReadyForTesting: (r) => { ready = r; },
  // Replaces the network for requests to strangers' addresses (tests and the review's PoC).
  setPublicFetchForTesting: (f) => { publicFetchForTesting = f; },
  configFor: (u) => configFor(u),
  callbackUrlFromRequest,
  defaultSettings,
  loadCaBundle,
  pickAuthMethod,
  validSettings,
};

// Who is signed in, and "Sign out", in the pad's toolbar and on the home page (lib/account.js).
const account = require('./lib/account');
const signedIn = (renderContext) => {
  const req = renderContext && renderContext.req;
  const info = req && req.session && req.session.ep_solid_oidc && req.session.ep_solid_oidc.userinfo;
  return info && typeof info.webid === 'string' ? info : null;
};
const addAccount = (tag, place) => (hookName, args) => {
  if (!ready) return;
  const info = signedIn(args.renderContext);
  if (!info) return;
  args.content += account.accountHtml({
    webId: info.webid,
    name: typeof info.name === 'string' ? info.name : '',
    logoutUrl: endpointUrl('logout'),
    scriptUrl: endpointUrl('accounts.js'),
    tag,
    place,
  });
};
exports.eejsBlock_editbarMenuRight = addAccount('li', 'pad');
exports.eejsBlock_indexWrapper = addAccount('div', 'home');
const addStyles = (hookName, args) => { if (ready) args.content += account.ACCOUNT_CSS; };
exports.eejsBlock_styles = addStyles;
exports.eejsBlock_indexCustomStyles = addStyles;

// Authorship follows the WebID, not the browser (2026-12-06). Etherpad's author ID comes from a
// per-browser token unless a plugin names the key: with this, the same person is the same author
// on every device and after clearing cookies (and Etherpad then lets a pad's creator delete it
// without the deletion token, PadMessageHandler "durable identity").
exports.getAuthorId = (hookName, context) => {
  const username = context.user && context.user.username;
  if (typeof username === 'string' && /^https?:\/\//.test(username)) context.dbKey = `webid:${username}`;
};

// And a name: the one the profile gives itself, else the short WebID, when the browser sends none
// (a name the person typed in the user list wins, and stays theirs to change).
exports.handleMessage = (hookName, {message, socket}) => {
  if (!message || message.type !== 'CLIENT_READY') return undefined;
  const req = socket && socket.client && socket.client.request;
  const info = req && req.session && req.session.ep_solid_oidc && req.session.ep_solid_oidc.userinfo;
  if (!info || typeof info.webid !== 'string') return undefined;
  if (message.userInfo == null || typeof message.userInfo !== 'object') message.userInfo = {};
  if (!message.userInfo.name) message.userInfo.name = info.name || account.shortWebId(info.webid);
  return undefined;
};
