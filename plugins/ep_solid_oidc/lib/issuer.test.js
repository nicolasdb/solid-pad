import {describe, it, expect, vi} from 'vitest';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const t = require('./issuer.js');

const publicLookup = async () => [{address: '93.184.216.34', family: 4}];
const lookupTo = (address) => async () => [{address, family: address.includes(':') ? 6 : 4}];

describe('normalizeInput: what the person typed', () => {
  it('adds https:// to a bare host and keeps a given scheme', () => {
    expect(t.normalizeInput('pod.example.org').href).toBe('https://pod.example.org/');
    expect(t.normalizeInput('  https://pod.example.org/  ').href).toBe('https://pod.example.org/');
    expect(t.normalizeInput('http://localhost:3000/').protocol).toBe('http:');
  });
  it('keeps the fragment that makes a WebID', () => {
    expect(t.normalizeInput('pod.example.org/alice/profile/card#me').hash).toBe('#me');
  });
  it('refuses empty, too long and non-http schemes', () => {
    expect(() => t.normalizeInput('   ')).toThrow(t.SignInError);
    expect(() => t.normalizeInput('x'.repeat(3000))).toThrow(t.SignInError);
    expect(() => t.normalizeInput('ftp://pod.example.org/')).toThrow(t.SignInError);
    expect(() => t.normalizeInput('javascript:alert(1)')).toThrow(t.SignInError);
  });
});

describe('makeGuard: no request into the gateway network (SSRF)', () => {
  it('lets a public https host through', async () => {
    await expect(t.makeGuard({lookup: publicLookup})('https://pod.example.org/.well-known/openid-configuration')).resolves.toBeUndefined();
  });
  it('refuses http, other ports, credentials, IP literals, localhost and single-label hosts', async () => {
    const g = t.makeGuard({lookup: publicLookup});
    for (const u of ['http://pod.example.org/', 'https://pod.example.org:8443/', 'https://u:p@pod.example.org/',
      'https://10.0.0.5/', 'https://[::1]/', 'https://localhost/', 'https://a.localhost/', 'https://pad/']) {
      await expect(g(u), u).rejects.toThrow(t.SignInError);
    }
  });
  it('refuses a public-looking name that resolves to a private, loopback or link-local address', async () => {
    for (const a of ['10.1.2.3', '172.20.0.4', '192.168.1.1', '127.0.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1',
      // IPv6 forms the first version let through (review 2026-12-06): only global unicast passes now.
      '::127.0.0.1', '::7f00:1', '::ffff:0:7f00:1', '64:ff9b:1::a00:1', '2002:7f00:1::1', '2001:db8::1', 'fec0::1', '100::1']) {
      await expect(t.makeGuard({lookup: lookupTo(a)})('https://evil.example.org/'), a).rejects.toThrow(t.SignInError);
    }
  });
  it('trusts the operator\'s own issuer origin, even on http (the smoke run)', async () => {
    const lookup = vi.fn();
    await expect(t.makeGuard({trustedOrigins: ['http://localhost:3456'], lookup})('http://localhost:3456/x')).resolves.toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
  });
  it('guardedFetch checks before fetching and never follows redirects', async () => {
    const baseFetch = vi.fn(async () => new Response('ok'));
    const f = t.guardedFetch({guard: t.makeGuard({lookup: publicLookup}), baseFetch});
    await f('https://pod.example.org/x');
    expect(baseFetch.mock.calls[0][1].redirect).toBe('manual');
    await expect(f('https://127.0.0.1/')).rejects.toThrow(t.SignInError);
    expect(baseFetch).toHaveBeenCalledTimes(1);
  });
});

const ME = 'https://pod.example.org/alice/profile/card#me';
const DOC = 'https://pod.example.org/alice/profile/card';
const profile = (issuers, subject = '<#me>') => `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
${subject} solid:oidcIssuer ${issuers.map((i) => `<${i}>`).join(', ')}.`;

describe('safeLookup and the size cap: checked again at connect time, bounded answers', () => {
  it('refuses a name whose addresses are not all public (DNS rebinding after the guard)', async () => {
    const cb = vi.fn();
    t.safeLookup((h, o, done) => done(null, [{address: '93.184.216.34', family: 4}, {address: '127.0.0.1', family: 4}]))('x.example', {}, cb);
    expect(cb.mock.calls[0][0].code).toBe('ENOTPUBLIC');
  });
  it('answers in the shape the connector asked for', () => {
    const lookup = (h, o, done) => done(null, [{address: '93.184.216.34', family: 4}]);
    const one = vi.fn(); t.safeLookup(lookup)('x.example', {}, one);
    expect(one).toHaveBeenCalledWith(null, '93.184.216.34', 4);
    const all = vi.fn(); t.safeLookup(lookup)('x.example', {all: true}, all);
    expect(all).toHaveBeenCalledWith(null, [{address: '93.184.216.34', family: 4}]);
  });
  it('refuses an answer larger than the cap', async () => {
    const f = t.guardedFetch({guard: async () => {}, baseFetch: async () => new Response('x'.repeat(2048)), maxBytes: 1024});
    await expect(f('https://a.example/')).rejects.toThrow(t.SignInError);
    const g = t.guardedFetch({guard: async () => {}, baseFetch: async () => new Response('ok', {status: 201})});
    const res = await g('https://a.example/');
    expect([res.status, await res.text(), res instanceof Response]).toEqual([201, 'ok', true]);
  });
});

describe('parseOidcIssuers', () => {
  it('reads a relative <#me> against the document, and several issuers', () => {
    expect(t.parseOidcIssuers(profile(['https://a.example/', 'https://b.example/']), DOC, ME))
        .toEqual(['https://a.example/', 'https://b.example/']);
  });
  it('ignores issuers stated for another subject', () => {
    expect(t.parseOidcIssuers(profile(['https://a.example/'], '<#someone>'), DOC, ME)).toEqual([]);
  });
});

const fetchReturning = (body, status = 200) => vi.fn(async () => new Response(body, {status}));

describe('parseName: the author name a profile gives itself', () => {
  it('reads foaf:name, else vcard:fn, for the WebID only, as one short line', () => {
    const ttl = (s) => `@prefix foaf: <http://xmlns.com/foaf/0.1/>. @prefix vcard: <http://www.w3.org/2006/vcard/ns#>. ${s}`;
    expect(t.parseName(ttl('<#me> foaf:name "Nicolas De Barquin".'), DOC, ME)).toBe('Nicolas De Barquin');
    expect(t.parseName(ttl('<#me> vcard:fn "Alice".'), DOC, ME)).toBe('Alice');
    expect(t.parseName(ttl('<#other> foaf:name "Mallory".'), DOC, ME)).toBeNull();
    expect(t.parseName(ttl('<#me> foaf:name "  A\\nB\\t C  ".'), DOC, ME)).toBe('A B C');
    expect(t.parseName(ttl(`<#me> foaf:name "${'x'.repeat(80)}".`), DOC, ME)).toHaveLength(50);
  });
  it('assertIssuerListed returns it from the same read', async () => {
    const f = fetchReturning(`${profile(['https://a.example/'])} <#me> <http://xmlns.com/foaf/0.1/name> "Alice".`);
    await expect(t.assertIssuerListed(ME, 'https://a.example/', f)).resolves.toEqual({name: 'Alice'});
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('assertIssuerListed: a provider may only vouch for WebIDs that name it', () => {
  it('accepts the issuer the profile names, trailing slash or not', async () => {
    await expect(t.assertIssuerListed(ME, 'https://a.example', fetchReturning(profile(['https://a.example/'])))).resolves.toEqual({name: null});
  });
  it('denies an issuer the profile does not name (a provider minting a member\'s WebID)', async () => {
    await expect(t.assertIssuerListed(ME, 'https://evil.example/', fetchReturning(profile(['https://a.example/'])))).rejects.toThrow(t.SignInError);
  });
  it('denies when the profile is unreadable or not Turtle', async () => {
    await expect(t.assertIssuerListed(ME, 'https://a.example/', fetchReturning('', 404))).rejects.toThrow(t.SignInError);
    await expect(t.assertIssuerListed(ME, 'https://a.example/', fetchReturning('<<< not turtle'))).rejects.toThrow(t.SignInError);
    await expect(t.assertIssuerListed(ME, 'https://a.example/', vi.fn(async () => { throw new TypeError('fetch failed'); }))).rejects.toThrow(t.SignInError);
  });
  it('reads the profile document, not the WebID with its fragment', async () => {
    const f = fetchReturning(profile(['https://a.example/']));
    await t.assertIssuerListed(ME, 'https://a.example/', f);
    expect(f.mock.calls[0][0]).toBe(DOC);
  });
});

describe('resolveIssuer: from what was typed to a provider', () => {
  it('a provider address goes straight to discovery', async () => {
    const discover = vi.fn(async (u) => ({issuer: u}));
    expect(await t.resolveIssuer('pod.example.org', {discover, fetchFn: vi.fn()})).toEqual({issuer: 'https://pod.example.org/'});
  });
  it('a WebID (with #) is not probed: its profile names the provider', async () => {
    const discover = vi.fn(async (u) => ({issuer: u}));
    const fetchFn = fetchReturning(profile(['https://idp.example/']));
    expect(await t.resolveIssuer(ME, {discover, fetchFn})).toEqual({issuer: 'https://idp.example/'});
    expect(discover).toHaveBeenCalledTimes(1);
  });
  it('a pod address with a path falls back to its origin', async () => {
    const discover = vi.fn(async (u) => { if (u !== 'https://pod.example.org/') throw new Error('404'); return {issuer: u}; });
    expect(await t.resolveIssuer('https://pod.example.org/alice/', {discover, fetchFn: vi.fn()})).toEqual({issuer: 'https://pod.example.org/'});
  });
  it('says so when nothing answers, and lets a guard refusal through as it is', async () => {
    await expect(t.resolveIssuer('nothing.example.org', {discover: vi.fn(async () => { throw new Error('x'); }), fetchFn: vi.fn()}))
        .rejects.toThrow(/No Solid provider/);
    await expect(t.resolveIssuer('internal.example.org', {discover: vi.fn(async () => { throw new t.SignInError('not public'); }), fetchFn: vi.fn()}))
        .rejects.toThrow(/not public/);
  });
  it('refuses a /.well-known/ address (a forged document could claim another issuer)', async () => {
    const discover = vi.fn();
    await expect(t.resolveIssuer('https://evil.example/.well-known/openid-configuration', {discover, fetchFn: vi.fn()})).rejects.toThrow(t.SignInError);
    expect(discover).not.toHaveBeenCalled();
  });
  it('a WebID whose profile names no provider is refused', async () => {
    await expect(t.resolveIssuer(ME, {discover: vi.fn(), fetchFn: fetchReturning(profile([]).replace(/solid:oidcIssuer \./, ''))}))
        .rejects.toThrow(t.SignInError);
  });
});

describe('loginHintFor: the WebID asked for, or nothing', () => {
  it('takes ?login_hint= when it is an http(s) URL, else a typed WebID', () => {
    expect(t.loginHintFor('https://a.example/profile/card#me', 'other.example')).toBe('https://a.example/profile/card#me');
    expect(t.loginHintFor(undefined, 'a.example/profile/card#me')).toBe('https://a.example/profile/card#me');
    expect(t.loginHintFor(undefined, 'https://pod.example/')).toBeNull();
    expect(t.loginHintFor('ftp://a.example/#me', undefined)).toBeNull();
    expect(t.loginHintFor('', '')).toBeNull();
  });
});

describe('clientDocument: the pad as a public Solid-OIDC client', () => {
  it('names itself by the URL it is served at, PKCE and no secret', () => {
    const d = t.clientDocument({clientId: 'https://pad.example/ep_solid_oidc/client.jsonld', callbackUrl: 'https://pad.example/ep_solid_oidc/callback', baseUrl: 'https://pad.example/', name: 'Pad'});
    expect(d['@context']).toContain('https://www.w3.org/ns/solid/oidc-context.jsonld');
    expect(d.client_id).toBe('https://pad.example/ep_solid_oidc/client.jsonld');
    expect(d.redirect_uris).toEqual(['https://pad.example/ep_solid_oidc/callback']);
    expect(d.token_endpoint_auth_method).toBe('none');
    expect(d.scope).toBe('openid webid');
  });
});
