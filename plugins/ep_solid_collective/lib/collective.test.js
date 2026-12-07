import {describe, it, expect} from 'vitest';
import {parseCollectiveConfig, parseRoster, resolveCollective, parseMemberOf, forwardingTarget} from './collective';

const CONFIG = 'https://pod.example/coll/config.ttl';
const head = `@prefix sc: <https://w3id.org/solid-collective/vocab#>. @prefix hs: <https://pod.nicolasdb.eu/hyperscope/vocab#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.`;

describe('parseCollectiveConfig', () => {
  it('reads group, name and roster, resolving a relative roster against the config', () => {
    const c = parseCollectiveConfig(`${head}<#x> a sc:Collective, foaf:Group; foaf:name "X"; sc:roster <membres.ttl>.`, CONFIG);
    expect(c).toEqual({configUrl: CONFIG, group: CONFIG + '#x', name: 'X', roster: 'https://pod.example/coll/membres.ttl'});
  });
  it('reads the old hs: namespace', () => {
    const c = parseCollectiveConfig(`${head}<#x> a hs:Collective; foaf:name "X"; hs:roster <membres.ttl>.`, CONFIG);
    expect(c.roster).toBe('https://pod.example/coll/membres.ttl');
  });
  it('refuses a roster given in both namespaces: a guess here is a grant to the wrong people', () => {
    expect(() => parseCollectiveConfig(`${head}<#x> a sc:Collective; foaf:name "X"; sc:roster <a.ttl>; hs:roster <b.ttl>.`, CONFIG)).toThrow(/both sc:roster and hs:roster/);
  });
  it('refuses several collectives without a name, and picks the named one', () => {
    const t = `${head}<#a> a sc:Collective; foaf:name "A"; sc:roster <a.ttl>. <#b> a sc:Collective; foaf:name "B"; sc:roster <b.ttl>.`;
    expect(() => parseCollectiveConfig(t, CONFIG)).toThrow(/several/);
    expect(parseCollectiveConfig(t, CONFIG, CONFIG + '#b').roster).toBe('https://pod.example/coll/b.ttl');
  });
  it('refuses a file with no collective, no roster, or bad Turtle', () => {
    expect(() => parseCollectiveConfig(`${head}<#x> foaf:name "X".`, CONFIG)).toThrow(/declares no/);
    expect(() => parseCollectiveConfig(`${head}<#x> a sc:Collective; foaf:name "X".`, CONFIG)).toThrow(/exactly one roster/);
    expect(() => parseCollectiveConfig('<<<', CONFIG)).toThrow(/not valid Turtle/);
  });
});

describe('parseRoster', () => {
  it('lists only the members of the asked group', () => {
    const t = `@prefix foaf: <http://xmlns.com/foaf/0.1/>.
<config.ttl#x> foaf:member <https://a.example/p#me>, <https://b.example/p#me>. <config.ttl#y> foaf:member <https://c.example/p#me>.`;
    expect(parseRoster(t, 'https://pod.example/coll/membres.ttl', 'https://pod.example/coll/config.ttl#x'))
        .toEqual(['https://a.example/p#me', 'https://b.example/p#me']);
  });
});

describe('resolveCollective (ADR 006 §10: collective.ttl, config.ttl only forwards)', () => {
  const NEW = 'https://pod.example/coll/collective.ttl';
  const OLD = 'https://pod.example/coll/config.ttl';
  const newDoc = `@prefix sc: <https://w3id.org/solid-collective/vocab#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#openfab> a sc:Collective; foaf:name "OpenFab"; sc:roster <collective/members.ttl>.`;
  const forward = `@prefix owl: <http://www.w3.org/2002/07/owl#>. <#openfab> owl:sameAs <${NEW}#openfab>.`;
  const reader = (docs) => async (url) => { if (!(url in docs)) throw new Error(`${url} answered 404`); return docs[url]; };

  it('reads the new description, with the IRI taken from the address fragment', async () => {
    const c = await resolveCollective(reader({[NEW]: newDoc}), NEW + '#openfab');
    expect(c).toMatchObject({group: NEW + '#openfab', roster: 'https://pod.example/coll/collective/members.ttl'});
  });
  it('follows an old config.ttl link once, through owl:sameAs', async () => {
    const c = await resolveCollective(reader({[OLD]: forward, [NEW]: newDoc}), OLD + '#openfab');
    expect(c.group).toBe(NEW + '#openfab');
    expect(c.movedFrom).toBe(OLD + '#openfab'); // members not yet moved still name it
  });
  it('never requires config.ttl: a deleted forwarding note is only a 404 on an old link', async () => {
    await expect(resolveCollective(reader({[NEW]: newDoc}), OLD + '#openfab')).rejects.toThrow(/404/);
    expect((await resolveCollective(reader({[NEW]: newDoc}), NEW)).name).toBe('OpenFab');
  });
  it('does not loop on a note that forwards to itself', async () => {
    const loop = `@prefix owl: <http://www.w3.org/2002/07/owl#>. <#a> owl:sameAs <${OLD}#a>.`;
    await expect(resolveCollective(reader({[OLD]: loop}), OLD + '#a')).rejects.toThrow(/declares no/);
  });
});

describe('parseMemberOf: the person\'s half of the handshake', () => {
  const G = 'https://pod.example/coll/collective.ttl#x';
  const ME = 'https://a.example/p/card#me';
  const profile = (o) => `@prefix org: <http://www.w3.org/ns/org#>. <#me> org:memberOf ${o}.`;
  it('is true only for the asked collective, on the asked WebID', () => {
    expect(parseMemberOf(profile(`<${G}>`), 'https://a.example/p/card', ME, G)).toBe(true);
    expect(parseMemberOf(profile('<https://other.example/c#y>'), 'https://a.example/p/card', ME, G)).toBe(false);
    expect(parseMemberOf(profile(`<${G}>`).replace('<#me>', '<#someone>'), 'https://a.example/p/card', ME, G)).toBe(false);
  });
});

describe('forwardingTarget (copied from the backoffice, bcc7900)', () => {
  const OLD = 'https://pod.example/coll/config.ttl';
  const NEW = 'https://pod.example/coll/collective.ttl#x';
  const owl = '@prefix owl: <http://www.w3.org/2002/07/owl#>.';
  it('reads a note, only from the asked IRI', () => {
    const t = `${owl} <#x> owl:sameAs <${NEW}>.`;
    expect(forwardingTarget(t, OLD, OLD + '#x')).toBe(NEW);
    expect(forwardingTarget(t, OLD, OLD + '#y')).toBe(null);
  });
  it('is null for a document that declares a collective, for two targets, and for bad Turtle', () => {
    expect(forwardingTarget(`${owl} <#x> owl:sameAs <${NEW}>; a <https://w3id.org/solid-collective/vocab#Collective>.`, OLD, OLD + '#x')).toBe(null);
    expect(forwardingTarget(`${owl} <#x> owl:sameAs <${NEW}>, <https://e.example/c#z>.`, OLD, OLD + '#x')).toBe(null);
    expect(forwardingTarget('<<<', OLD, OLD + '#x')).toBe(null);
  });
});
