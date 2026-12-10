import {describe, it, expect, beforeEach} from 'vitest';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const plugin = require('./index.js');
const t = {...plugin.exportedForTestingOnly, authnFailure: plugin.authnFailure};

beforeEach(() => t.setSettingsForTesting({prohibited_usernames: ['admin', 'guest']}));

describe('identityFromClaims: the WebID is the username', () => {
  it('uses the webid claim (CSS sets sub and webid to the same value)', () => {
    const w = 'https://pod.example/alice/profile/card#me';
    expect(t.identityFromClaims({sub: w, webid: w}).webid).toBe(w);
  });
  it('prefers webid over a sub that is not a WebID', () => {
    const w = 'https://pod.example/alice/profile/card#me';
    expect(t.identityFromClaims({sub: 'opaque-123', webid: w}).sub).toBe(w);
  });
  it('falls back to sub only when it is an http(s) URL', () => {
    expect(t.identityFromClaims({sub: 'https://x.example/me#i'}).webid).toBe('https://x.example/me#i');
    expect(() => t.identityFromClaims({sub: 'opaque-123'})).toThrow(/invalid webid/);
  });
  it('refuses claims that could collide with Etherpad users or are not http(s)', () => {
    expect(() => t.identityFromClaims({webid: 'admin'})).toThrow();
    expect(() => t.identityFromClaims({webid: 'javascript:alert(1)'})).toThrow();
    expect(() => t.identityFromClaims(null)).toThrow(/missing/);
  });
});

describe('authnFailure: where a signed-out visitor goes', () => {
  const base = 'https://pad.example/';
  const fakeRes = () => {
    const r = {headers: {}, status: null, location: null};
    r.header = (k, v) => { r.headers[k] = v; return r; };
    r.status = (s) => { r.code = s; return {end: () => r}; };
    r.redirect = (code, url) => { r.code = code; r.location = url; };
    return r;
  };
  const get = (url, extra = {}) => ({method: 'GET', url, originalUrl: url, headers: {}, session: {}, ...extra});
  beforeEach(() => t.setReadyForTesting(true));

  it('goes to the default provider when the instance has no landing (unchanged)', () => {
    t.setSettingsForTesting({base_url: base});
    const req = get('/p/notes');
    const res = fakeRes();
    expect(t.authnFailure('authnFailure', {req, res})).toBe(true);
    expect(res.location).toBe('https://pad.example/ep_solid_oidc/login');
    expect(req.session.ep_solid_oidc.next).toBe('https://pad.example/p/notes');
  });

  // 2026-12-06: an expired session with its cookie left, a sign-in abandoned at the provider, and
  // a shared /p/… link all skipped the gateway's landing and went to the default provider.
  it('goes to the landing when there is one, and keeps the page asked for', () => {
    t.setSettingsForTesting({base_url: base, landing_path: '/signin'});
    const req = get('/p/notes');
    const res = fakeRes();
    t.authnFailure('authnFailure', {req, res});
    expect(res.code).toBe(303);
    expect(res.location).toBe('https://pad.example/signin');
    expect(req.session.ep_solid_oidc.next).toBe('https://pad.example/p/notes');
  });

  it('never sends the landing path back to itself (gateway not serving it): default provider', () => {
    t.setSettingsForTesting({base_url: base, landing_path: '/signin'});
    const res = fakeRes();
    t.authnFailure('authnFailure', {req: get('/signin'), res});
    expect(res.location).toBe('https://pad.example/ep_solid_oidc/login');
  });

  it('keeps next on this pad only', () => {
    t.setSettingsForTesting({base_url: base, landing_path: '/signin'});
    const req = get('//evil.example/x');
    t.authnFailure('authnFailure', {req, res: fakeRes()});
    expect(new URL(req.session.ep_solid_oidc.next).origin).toBe('https://pad.example');
  });

  it('answers 401 to a non-GET request, landing or not', () => {
    t.setSettingsForTesting({base_url: base, landing_path: '/signin'});
    const res = fakeRes();
    t.authnFailure('authnFailure', {req: get('/p/notes', {method: 'POST'}), res});
    expect(res.code).toBe(401);
    expect(res.location).toBe(null);
  });
});

// Remembered accounts (slice 2, 2026-12-10): one script, reachable signed out, and the chip that
// feeds it on signed-in pages.
describe('remembered accounts: the script and the chip', () => {
  beforeEach(() => {
    t.setReadyForTesting(true);
    t.setSettingsForTesting({base_url: 'https://pad.example/', prohibited_usernames: []});
  });
  it('serves /ep_solid_oidc/accounts.js as JavaScript, no-cache, and lets it through signed out', () => {
    const routes = {};
    plugin.expressCreateServer('x', {app: {get: (p, h) => { routes[p] = h; }}});
    const sent = {};
    const res = {
      type: (v) => { sent.type = v; return res; },
      set: (k, v) => { sent[k] = v; return res; },
      send: (b) => { sent.body = b; return res; },
    };
    routes['/ep_solid_oidc/accounts.js']({}, res, () => { throw new Error('fell through'); });
    expect(sent.type).toBe('application/javascript');
    expect(sent['Cache-Control']).toBe('no-cache');
    expect(sent.body).toContain('pad:identities');
    expect(plugin.preAuthorize('preAuthorize', {req: {path: '/ep_solid_oidc/accounts.js'}})).toBe(true);
  });
  it('gives the chip the WebID, the profile name and the script', () => {
    const args = {content: '', renderContext: {req: {session: {ep_solid_oidc: {userinfo: {
      webid: 'https://pod.example/alice/profile/card#me', name: 'Alice'}}}}}};
    plugin.eejsBlock_editbarMenuRight('eejsBlock_editbarMenuRight', args);
    expect(args.content).toContain('data-webid="https://pod.example/alice/profile/card#me" data-name="Alice"');
    expect(args.content).toContain('<script src="https://pad.example/ep_solid_oidc/accounts.js" defer></script>');
  });
  it('adds nothing signed out', () => {
    const args = {content: '', renderContext: {req: {session: {}}}};
    plugin.eejsBlock_indexWrapper('eejsBlock_indexWrapper', args);
    expect(args.content).toBe('');
  });
});
