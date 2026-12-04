import {describe, it, expect} from 'vitest';
import {parseCollectiveConfig, parseRoster} from './collective';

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
