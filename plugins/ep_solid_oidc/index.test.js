import {describe, it, expect, beforeEach} from 'vitest';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {exportedForTestingOnly: t} = require('./index.js');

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
