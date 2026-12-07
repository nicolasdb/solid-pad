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

describe('roster handshake: the OLD IRI of a collective that moved (ADR 006 §10, MoM 2026-12-07)', () => {
  // make() reads the collective at CONFIG#x: that is the group, the NEW IRI the pad is configured with.
  const G = CONFIG + '#x';
  const OLD_DOC = 'https://pod.example/old/config.ttl';
  const OLD = OLD_DOC + '#x';
  const PROFILE = 'https://a.example/p';
  const owl = '@prefix owl: <http://www.w3.org/2002/07/owl#>.';
  const note = (to, from = '<#x>') => `${owl} ${from} owl:sameAs <${to}>.`;
  const naming = (...iris) => `<#me> <http://www.w3.org/ns/org#memberOf> ${iris.map((i) => `<${i}>`).join(', ')}.`;
  const serve = (docs) => vi.fn(async (url) => (url in docs ? new Response(docs[url]) : new Response('?', {status: 404})));

  it('lets in a listed member whose profile names the old IRI, when its document is a note forwarding to the group', async () => {
    const profileFetch = serve({[PROFILE]: naming(OLD), [OLD_DOC]: note(G)});
    const {r} = make(rosterTtl(ALICE), {profileFetch});
    expect(await r.explain(ALICE)).toEqual({status: 'member', name: 'X'});
    expect(profileFetch).toHaveBeenCalledTimes(2);
    expect(await r.isMember(ALICE)).toBe(true); // kept like any handshake
    expect(profileFetch).toHaveBeenCalledTimes(2);
  });
  it('still takes the exact new IRI with no extra read', async () => {
    const profileFetch = serve({[PROFILE]: naming(G)});
    expect(await make(rosterTtl(ALICE), {profileFetch}).r.isMember(ALICE)).toBe(true);
    expect(profileFetch).toHaveBeenCalledTimes(1);
  });
  it('refuses a note that forwards somewhere else', async () => {
    const profileFetch = serve({[PROFILE]: naming(OLD), [OLD_DOC]: note('https://other.example/c.ttl#y')});
    expect(await make(rosterTtl(ALICE), {profileFetch}).r.explain(ALICE)).toEqual({status: 'no-handshake', name: 'X'});
  });
  it('refuses a document that declares a collective: it is never a note, whatever sameAs it adds', async () => {
    const declares = `${note(G)} <#x> a <https://w3id.org/solid-collective/vocab#Collective>.`;
    const profileFetch = serve({[PROFILE]: naming(OLD), [OLD_DOC]: declares});
    expect(await make(rosterTtl(ALICE), {profileFetch}).r.isMember(ALICE)).toBe(false);
  });
  it('refuses a sameAs from another IRI than the one the member names', async () => {
    const profileFetch = serve({[PROFILE]: naming(OLD), [OLD_DOC]: note(G, '<#someone-else>')});
    expect(await make(rosterTtl(ALICE), {profileFetch}).r.isMember(ALICE)).toBe(false);
  });
  it('refuses when the note is unreadable, and does not keep that failure', async () => {
    const profileFetch = serve({[PROFILE]: naming(OLD)}); // OLD_DOC answers 404
    const {r, logger} = make(rosterTtl(ALICE), {profileFetch});
    expect(await r.isMember(ALICE)).toBe(false);
    expect(logger.warn).toHaveBeenCalled();
    expect(await r.isMember(ALICE)).toBe(false);
    expect(profileFetch).toHaveBeenCalledTimes(4); // read again: a failed read is not kept
  });
  it('follows one hop only: a note forwarding to another note is not followed', async () => {
    const MID = 'https://pod.example/mid/config.ttl';
    const profileFetch = serve({[PROFILE]: naming(OLD), [OLD_DOC]: note(MID + '#x'), [MID]: note(G)});
    expect(await make(rosterTtl(ALICE), {profileFetch}).r.isMember(ALICE)).toBe(false);
    expect(profileFetch.mock.calls.map((c) => c[0])).not.toContain(MID);
  });
  it('reads at most three other documents, http(s) only, with a timeout and never the agent token', async () => {
    const others = [1, 2, 3].map((n) => `https://o${n}.example/c.ttl#c`);
    const profileFetch = serve({[PROFILE]: naming('urn:x:y', ...others, OLD), [OLD_DOC]: note(G)});
    const {r, fetch} = make(rosterTtl(ALICE), {profileFetch});
    expect(await r.isMember(ALICE)).toBe(false); // the fourth document is never read
    const urls = profileFetch.mock.calls.map((c) => c[0]);
    expect(urls).toEqual([PROFILE, ...others.map((o) => o.split('#')[0])]);
    for (const [, init] of profileFetch.mock.calls.slice(1)) expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(fetch.mock.calls.map((c) => c[0])).not.toContain(OLD_DOC); // the agent's fetch is for the roster only
  });
  it('takes the old IRI with no extra read when the pad itself was configured with the old link', async () => {
    const NEW = 'https://pod.example/coll/collective.ttl';
    const docs = {
      [OLD_DOC]: note(NEW + '#x'),
      [NEW]: `@prefix sc: <https://w3id.org/solid-collective/vocab#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#x> a sc:Collective; foaf:name "X"; sc:roster <collective/members.ttl>.`,
      'https://pod.example/coll/collective/members.ttl': `<${NEW}#x> <http://xmlns.com/foaf/0.1/member> <${ALICE}>.`,
    };
    const fetch = async (url) => (url in docs ? new Response(docs[url]) : new Response('?', {status: 404}));
    const profileFetch = serve({[PROFILE]: naming(OLD)});
    const r = createRoster({fetch, profileFetch, configUrl: OLD, logger: {warn: vi.fn(), error: vi.fn(), info: vi.fn()}});
    expect(await r.isMember(ALICE)).toBe(true);
    expect(profileFetch).toHaveBeenCalledTimes(1);
  });
});
