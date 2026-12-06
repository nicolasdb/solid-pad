import {describe, it, expect, vi} from 'vitest';
import {createRoster} from './roster';

const CONFIG = 'https://pod.example/coll/config.ttl';
const configTtl = `@prefix sc: <https://w3id.org/solid-collective/vocab#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#x> a sc:Collective; foaf:name "X"; sc:roster <membres.ttl>.`;
const rosterTtl = (...ids) => `@prefix foaf: <http://xmlns.com/foaf/0.1/>. <config.ttl#x> foaf:member ${ids.map((i) => `<${i}>`).join(', ')}.`;
const ALICE = 'https://a.example/p#me';

const make = (roster, opts = {}) => {
  let clock = 0;
  const state = {roster, down: false, calls: 0};
  const fetch = vi.fn(async (url) => {
    state.calls++;
    if (state.down) return new Response('no', {status: 503});
    if (url === CONFIG) return new Response(configTtl);
    if (url === 'https://pod.example/coll/membres.ttl') return new Response(state.roster);
    return new Response('?', {status: 404});
  });
  const logger = {warn: vi.fn(), error: vi.fn(), info: vi.fn()};
  const r = createRoster({fetch, configUrl: CONFIG, now: () => clock, logger, ttlMs: 60_000, staleMs: 600_000, ...opts});
  return {r, state, fetch, logger, tick: (ms) => { clock += ms; }};
};

describe('roster', () => {
  it('lets a listed WebID in and keeps an unlisted one out', async () => {
    const {r} = make(rosterTtl(ALICE));
    expect(await r.isMember(ALICE)).toBe(true);
    expect(await r.isMember('https://mallory.example/p#me')).toBe(false);
    expect(await r.isMember(undefined)).toBe(false);
  });
  it('denies everyone when the roster was never readable (unreadable means deny)', async () => {
    const {r, state, logger} = make(rosterTtl(ALICE));
    state.down = true;
    expect(await r.isMember(ALICE)).toBe(false);
    expect(logger.error).toHaveBeenCalled();
  });
  it('reads once within the TTL, even for a burst', async () => {
    const {r, state} = make(rosterTtl(ALICE));
    await Promise.all([r.isMember(ALICE), r.isMember(ALICE), r.isMember(ALICE)]);
    await r.isMember(ALICE);
    expect(state.calls).toBe(2); // config + roster, once
  });
  it('picks up a removal after the TTL', async () => {
    const {r, state, tick} = make(rosterTtl(ALICE));
    expect(await r.isMember(ALICE)).toBe(true);
    state.roster = rosterTtl('https://b.example/p#me');
    tick(61_000);
    expect(await r.isMember(ALICE)).toBe(false);
  });
  it('keeps the last good roster through a short pod outage, then stops', async () => {
    const {r, state, tick, logger} = make(rosterTtl(ALICE));
    expect(await r.isMember(ALICE)).toBe(true);
    state.down = true;
    tick(61_000);
    expect(await r.isMember(ALICE)).toBe(true);
    expect(logger.warn).toHaveBeenCalled();
    tick(600_000);
    expect(await r.isMember(ALICE)).toBe(false);
  });
});

describe('roster handshake', () => {
  const G = 'https://pod.example/coll/config.ttl#x';
  const profile = (on) => async () => new Response(on ? `@prefix org: <http://www.w3.org/ns/org#>. <#me> org:memberOf <${G}>.` : '<#me> a <http://xmlns.com/foaf/0.1/Person>.');

  it('lets in only a listed person whose own profile names the collective', async () => {
    expect(await make(rosterTtl(ALICE), {profileFetch: profile(true)}).r.isMember(ALICE)).toBe(true);
    expect(await make(rosterTtl(ALICE), {profileFetch: profile(false)}).r.isMember(ALICE)).toBe(false); // listed, but she left
    expect(await make(rosterTtl(), {profileFetch: profile(true)}).r.isMember(ALICE)).toBe(false); // says so, but not listed
  });
  it('is out when the profile cannot be read', async () => {
    const {r, logger} = make(rosterTtl(ALICE), {profileFetch: async () => new Response('no', {status: 503})});
    expect(await r.isMember(ALICE)).toBe(false);
    expect(logger.warn).toHaveBeenCalled();
  });

});

describe('roster.explain: why someone is out, for the refusal page', () => {
  const BOB = 'https://b.example/p#me';
  const profiles = {
    'https://a.example/p': '<#me> <http://www.w3.org/ns/org#memberOf> <https://pod.example/coll/config.ttl#x> .',
    'https://b.example/p': '<#me> <http://xmlns.com/foaf/0.1/name> "Bob" .',
  };
  const profileFetch = async (url) => (profiles[url] ? new Response(profiles[url]) : new Response('?', {status: 404}));
  it('tells member, not listed and listed-without-handshake apart, with the collective\'s name', async () => {
    const {r} = make(rosterTtl(ALICE, BOB), {profileFetch});
    expect(await r.explain(ALICE)).toEqual({status: 'member', name: 'X'});
    expect(await r.explain(BOB)).toEqual({status: 'no-handshake', name: 'X'});
    expect(await r.explain('https://m.example/p#me')).toEqual({status: 'not-listed', name: 'X'});
    expect(await r.explain(undefined)).toEqual({status: 'not-listed'});
  });
  it('says unknown, not "not listed", when the roster cannot be read', async () => {
    const {r, state} = make(rosterTtl(ALICE));
    state.down = true;
    expect(await r.explain(ALICE)).toEqual({status: 'unknown'});
  });
});
