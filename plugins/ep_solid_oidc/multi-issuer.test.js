// The sign-in end to end against fake providers, with the real openid-client: the review's proof
// of concept (2026-12-06) kept as a regression test. A forged discovery document claimed the
// default provider's issuer, got the registered client's secret, a session as a member, and
// replaced the default configuration for everyone. Each case below is one door it went through.
import {describe, it, expect, beforeAll} from 'vitest';
import {createRequire} from 'node:module';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const dns = require('node:dns');
const plugin = require('./index.js');

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {'content-type': 'application/json'}});
const {privateKey, publicKey} = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'});
const otherKey = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'}).privateKey;
const jwk = {...publicKey.export({format: 'jwk'}), kid: 'k1', alg: 'ES256', use: 'sig'};
let signingKey = privateKey;
const sign = (claims) => {
  const h = b64({alg: 'ES256', kid: 'k1', typ: 'JWT'}); const p = b64(claims);
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(`${h}.${p}`), {key: signingKey, dsaEncoding: 'ieee-p1363'}).toString('base64url')}`;
};
const meta = (host, issuer = `https://${host}/`) => ({
  issuer, authorization_endpoint: `https://${host}/auth`, token_endpoint: `https://${host}/token`, jwks_uri: `https://${host}/jwks`,
  response_types_supported: ['code'], token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
  authorization_response_iss_parameter_supported: true, id_token_signing_alg_values_supported: ['ES256'],
});
const ALICE = 'https://alice.example/profile/card#me';
const tokenRequests = [];
const token = {iss: null, aud: null, nonce: null};
const net = async (url, opts = {}) => {
  url = String(url);
  if (url === 'https://legit.example/.well-known/openid-configuration') return json(meta('legit.example'));
  if (url === 'https://evil.example/.well-known/openid-configuration') return json(meta('evil.example', 'https://legit.example/'));
  if (url === 'https://other.example/.well-known/openid-configuration') return json(meta('other.example'));
  // openid-client skips its own issuer check for *.b2clogin.com: only ours refuses this one.
  if (url === 'https://evil.b2clogin.com/.well-known/openid-configuration') return json(meta('evil.b2clogin.com', 'https://legit.example/'));
  if (url.endsWith('/jwks')) return json({keys: [jwk]});
  if (url.endsWith('/token')) {
    tokenRequests.push({url, body: String(opts.body || '')});
    const now = Math.floor(Date.now() / 1000);
    return json({access_token: 'x', token_type: 'Bearer', id_token: sign({iss: token.iss, aud: token.aud, sub: ALICE, webid: ALICE, nonce: token.nonce, iat: now, exp: now + 300})});
  }
  if (url === 'https://alice.example/profile/card') return new Response('<#me> <http://www.w3.org/ns/solid/terms#oidcIssuer> <https://other.example/> .');
  if (url === 'https://mallory.example/profile/card') return new Response('<#me> <http://www.w3.org/ns/solid/terms#oidcIssuer> <https://evil.example/.well-known/openid-configuration> .');
  return new Response('nope', {status: 404});
};

const routes = {};
const BASE_SETTINGS = {
  base_url: 'https://pad.example/', issuer: 'https://legit.example/', client_id: 'pad', client_secret: 's3cret', scope: ['openid', 'webid'],
};
const loadWith = (extra) => plugin.loadSettings('loadSettings', {settings: {ep_solid_oidc: {...BASE_SETTINGS, ...extra}}});
// A landing at a path (LANDING_PATH, pad.mapsofmaking.org: /signin) for one test, then the
// settings every other test expects.
const withLanding = async (fn) => {
  await loadWith({landing_path: '/signin'});
  try { await fn(); } finally { await loadWith({}); }
};
const mkRes = () => ({redirected: null, statusCode: 200, body: '', cleared: null, clearCookie(n, o) { this.cleared = [n, o]; },
  status(s) { this.statusCode = s; return this; }, type() { return this; }, set() { return this; },
  send(b) { this.body = b; return this; }, redirect(s, u) { this.statusCode = s; this.redirected = u; }});
const login = async (issuer, session = {}) => {
  const res = mkRes();
  let error = null;
  await routes['/ep_solid_oidc/login']({query: issuer ? {issuer} : {}, session, url: '/x'}, res, (e) => { error = e; });
  return {res, session, error};
};
const callback = async (session, {iss = token.iss} = {}) => {
  const au = new URL(session.lastRedirect);
  const url = `/ep_solid_oidc/callback?code=abc&state=${au.searchParams.get('state')}${iss ? `&iss=${encodeURIComponent(iss)}` : ''}`;
  const res = mkRes();
  let error = null;
  await routes['/ep_solid_oidc/callback']({url, originalUrl: url, session}, res, (e) => { error = e; });
  return {res, error};
};
const start = async (issuer, iss) => {
  const {res, session} = await login(issuer);
  const au = new URL(res.redirected);
  session.lastRedirect = res.redirected;
  Object.assign(token, {iss, aud: au.searchParams.get('client_id'), nonce: au.searchParams.get('nonce')});
  return session;
};

beforeAll(async () => {
  dns.promises.lookup = async () => [{address: '93.184.216.34', family: 4}];
  plugin.exportedForTestingOnly.setPublicFetchForTesting(net);
  const quiet = {debug() {}, info() {}, warn() {}, error() {}};
  await plugin.init_ep_solid_oidc('init', {logger: quiet});
  await loadWith({});
  plugin.expressCreateServer('x', {app: {get: (p, h) => { routes[p] = h; }}});
});

describe('multi-issuer sign-in against fake providers', () => {
  it('refuses a /.well-known/ address, typed or named by a profile', async () => {
    expect((await login('https://evil.example/.well-known/openid-configuration')).res.statusCode).toBe(400);
    expect((await login('https://mallory.example/profile/card#me')).res.statusCode).toBe(400);
  });
  it('refuses a provider whose document claims another issuer', async () => {
    await expect(plugin.exportedForTestingOnly.configFor('https://evil.example/')).rejects.toThrow();
    // Our own check (index.js configFor), not openid-client's: it skips this host.
    await expect(plugin.exportedForTestingOnly.configFor('https://evil.b2clogin.com/')).rejects.toThrow(/names another provider/);
  });
  it('never sends the secret elsewhere, and the default sign-in still goes to the default provider', async () => {
    const {res} = await login(null);
    expect(res.redirected.startsWith('https://legit.example/auth')).toBe(true);
    expect(tokenRequests.filter((r) => !r.url.startsWith('https://legit.example/'))).toEqual([]);
  });
  it('lets a member in through the provider their profile names, as a public client', async () => {
    const session = await start('other.example', 'https://other.example/');
    expect(token.aud).toBe('https://pad.example/ep_solid_oidc/client.jsonld');
    const {res} = await callback(session);
    expect(res.statusCode).toBe(303);
    expect(session.ep_solid_oidc.userinfo).toEqual({sub: ALICE, webid: ALICE, iss: 'https://other.example/', name: null});
    expect(tokenRequests.at(-1).body).not.toContain('s3cret');
  });
  it('passes prompt=consent (the refusal page\'s "switch account"), and nothing else', async () => {
    const go = async (query) => {
      const res = mkRes();
      await routes['/ep_solid_oidc/login']({query, session: {}, url: '/x'}, res, () => {});
      return new URL(res.redirected).searchParams.get('prompt');
    };
    expect(await go({issuer: 'other.example', prompt: 'consent'})).toBe('consent');
    expect(await go({prompt: 'none'})).toBeNull();
    expect(await go({})).toBeNull();
  });
  it('passes the WebID asked for as login_hint (solid-kit ADR 016), never anything else', async () => {
    const hint = async (query) => {
      const res = mkRes();
      await routes['/ep_solid_oidc/login']({query, session: {}, url: '/x'}, res, () => {});
      return new URL(res.redirected).searchParams.get('login_hint');
    };
    // A typed WebID is its own hint; the provider it names gets the request.
    expect(await hint({issuer: ALICE})).toBe(ALICE);
    // An explicit hint wins (a remembered account on the landing).
    expect(await hint({issuer: 'other.example', login_hint: ALICE})).toBe(ALICE);
    // A provider address is no WebID: no hint.
    expect(await hint({issuer: 'other.example'})).toBeNull();
    expect(await hint({})).toBeNull();
    // Not an http(s) URL, credentials in it, too long, or not a string: dropped, sign-in goes on.
    expect(await hint({issuer: 'other.example', login_hint: 'javascript:alert(1)'})).toBeNull();
    expect(await hint({issuer: 'other.example', login_hint: 'https://u:p@alice.example/#me'})).toBeNull();
    expect(await hint({issuer: 'other.example', login_hint: `https://alice.example/${'a'.repeat(600)}#me`})).toBeNull();
    expect(await hint({issuer: 'other.example', login_hint: [ALICE, ALICE]})).toBeNull();
  });
  it('refuses a provider the profile does not name, and stores nothing', async () => {
    const session = await start(null, 'https://legit.example/');
    const {res} = await callback(session);
    expect(res.statusCode).toBe(403);
    expect(session.ep_solid_oidc.userinfo).toBeUndefined();
  });
  it('refuses a callback without iss from a non-default provider (mix-up)', async () => {
    const session = await start('other.example', 'https://other.example/');
    const {error} = await callback(session, {iss: null});
    expect(error).toBeTruthy();
    expect(session.ep_solid_oidc.userinfo).toBeUndefined();
  });
  it('refuses an id_token signed with another key', async () => {
    const session = await start('other.example', 'https://other.example/');
    signingKey = otherKey;
    try {
      const {error} = await callback(session);
      expect(error).toBeTruthy();
      expect(session.ep_solid_oidc.userinfo).toBeUndefined();
    } finally { signingKey = privateKey; }
  });
});

describe('who is signed in, and sign-out', () => {
  it('puts the WebID and a sign-out link in the toolbar, only for a signed-in session', () => {
    const args = {content: '', renderContext: {req: {session: {ep_solid_oidc: {userinfo: {webid: ALICE}}}}}};
    plugin.eejsBlock_editbarMenuRight('eejsBlock_editbarMenuRight', args);
    expect(args.content).toContain('alice.example');
    expect(args.content).toContain('https://pad.example/ep_solid_oidc/logout');
    const anon = {content: '', renderContext: {req: {session: {}}}};
    plugin.eejsBlock_editbarMenuRight('eejsBlock_editbarMenuRight', anon);
    expect(anon.content).toBe('');
  });
  // 2026-12-07: a plain sign-out landed on / without ?switch; the provider still remembered the
  // WebID and signing in again came back as the same one, with no choice.
  it('sign-out ends the session, clears the cookie, and the landing asks which WebID (?switch=1)', async () => {
    const res = {...mkRes(), cleared: null, clearCookie(n, o) { this.cleared = [n, o]; }};
    await routes['/ep_solid_oidc/logout']({url: '/ep_solid_oidc/logout', query: {}, session: {destroy: (cb) => cb()}}, res, () => {});
    expect(res.cleared).toEqual(['express_sid', {path: '/'}]);
    expect([res.statusCode, res.redirected]).toEqual([303, 'https://pad.example/?switch=1']);
  });
  it('sign-out with a landing at /signin goes there, with ?switch=1', async () => {
    await withLanding(async () => {
      const res = mkRes();
      await routes['/ep_solid_oidc/logout']({url: '/ep_solid_oidc/logout', query: {}, session: {destroy: (cb) => cb()}}, res, () => {});
      expect([res.statusCode, res.redirected, res.cleared && res.cleared[0]]).toEqual([303, 'https://pad.example/signin?switch=1', 'express_sid']);
    });
  });
});

describe('ways back to the landing (2026-12-06)', () => {
  const cb = async (url, session) => {
    const res = mkRes();
    let error = null;
    await routes['/ep_solid_oidc/callback']({url, originalUrl: url, session}, res, (e) => { error = e; });
    return {res, error};
  };
  const destroyable = (extra = {}) => ({...extra, destroy(fn) { this.destroyed = true; fn(); }});
  it('Cancel at the provider (error=access_denied) goes back to the landing, not a 500', async () => {
    const session = destroyable({ep_solid_oidc: {callbackChecks: {state: 's', issuer: 'https://other.example/'}}});
    const {res, error} = await cb('/ep_solid_oidc/callback?error=access_denied&error_description=User%20cancelled', session);
    expect(error).toBeNull();
    expect([res.statusCode, res.redirected, res.cleared && res.cleared[0], session.destroyed]).toEqual([303, 'https://pad.example/', 'express_sid', true]);
  });
  it('another provider error is said, with the way back through sign-out', async () => {
    const {res} = await cb('/ep_solid_oidc/callback?error=server_error', destroyable({ep_solid_oidc: {callbackChecks: {}}}));
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('server_error');
    expect(res.body).toContain('https://pad.example/ep_solid_oidc/logout');
  });
  it('a callback with no sign-in under way goes back to the landing', async () => {
    const {res, error} = await cb('/ep_solid_oidc/callback?code=x&state=y', destroyable());
    expect(error).toBeNull();
    expect([res.statusCode, res.redirected]).toEqual([303, 'https://pad.example/']);
  });
  it('sign-out with ?switch lands on /?switch=1 (the landing asks prompt=consent)', async () => {
    const res = mkRes();
    await routes['/ep_solid_oidc/logout']({url: '/ep_solid_oidc/logout?switch=1', query: {switch: '1'}, session: destroyable()}, res, () => {});
    expect(res.redirected).toBe('https://pad.example/?switch=1');
  });
  // 2026-12-07, pad.mapsofmaking.org (LANDING_PATH=/signin, no landing at /): the refusal page's
  // "Changer de compte" went to /?switch=1, Etherpad sent it on to /signin and the ?switch was
  // lost, so the refused WebID came straight back in. Straight to the landing now.
  it('with a landing at /signin, "switch account" goes there with ?switch=1, not through /', async () => {
    await withLanding(async () => {
      const res = mkRes();
      await routes['/ep_solid_oidc/logout']({url: '/ep_solid_oidc/logout?switch=1', query: {switch: '1'}, session: destroyable()}, res, () => {});
      expect([res.statusCode, res.redirected]).toEqual([303, 'https://pad.example/signin?switch=1']);
    });
  });
  it('with a landing at /signin, Cancel and a stray callback go there too, without switch', async () => {
    await withLanding(async () => {
      const session = destroyable({ep_solid_oidc: {callbackChecks: {state: 's', issuer: 'https://other.example/'}}});
      const cancel = await cb('/ep_solid_oidc/callback?error=access_denied', session);
      expect([cancel.res.statusCode, cancel.res.redirected, session.destroyed]).toEqual([303, 'https://pad.example/signin', true]);
      const stray = await cb('/ep_solid_oidc/callback?code=x&state=y', destroyable());
      expect([stray.res.statusCode, stray.res.redirected]).toEqual([303, 'https://pad.example/signin']);
    });
  });
});

describe('authorship follows the WebID', () => {
  it('keys the author on the WebID, not the browser token', () => {
    const context = {dbKey: 'token-abc', token: 'token-abc', user: {username: ALICE}};
    plugin.getAuthorId('getAuthorId', context);
    expect(context.dbKey).toBe(`webid:${ALICE}`);
    const admin = {dbKey: 't', user: {username: 'admin'}};
    plugin.getAuthorId('getAuthorId', admin);
    expect(admin.dbKey).toBe('t');
  });
  it('names the author from the profile (else the short WebID) when the browser sends no name', () => {
    const socket = (info) => ({client: {request: {session: {ep_solid_oidc: {userinfo: info}}}}});
    const m1 = {type: 'CLIENT_READY', userInfo: {colorId: null, name: null}};
    plugin.handleMessage('handleMessage', {message: m1, socket: socket({webid: ALICE, name: 'Alice'})});
    expect(m1.userInfo.name).toBe('Alice');
    const m2 = {type: 'CLIENT_READY'};
    plugin.handleMessage('handleMessage', {message: m2, socket: socket({webid: ALICE, name: null})});
    expect(m2.userInfo.name).toBe('alice.example');
    const m3 = {type: 'CLIENT_READY', userInfo: {name: 'Typed by me'}};
    plugin.handleMessage('handleMessage', {message: m3, socket: socket({webid: ALICE, name: 'Alice'})});
    expect(m3.userInfo.name).toBe('Typed by me');
  });
});

