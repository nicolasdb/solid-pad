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
