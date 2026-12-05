import {describe, it, expect, inject} from 'vitest';
import {createRequire} from 'node:module';
import {signIn} from './cast.mjs';
const require = createRequire(import.meta.url);
const {createAgent} = require('../../plugins/ep_solid_snapshot/lib/agent.js');
const {findPodRoot} = require('../../plugins/ep_solid_snapshot/lib/podRoot.js');
const {createTarget} = require('../../plugins/ep_solid_snapshot/lib/target.js');
const {createSnapshotter} = require('../../plugins/ep_solid_snapshot/lib/snapshot.js');

const base = inject('base');
const cast = inject('cast');
const agent = createAgent({clientId: cast.agent.id, clientSecret: cast.agent.secret, oidcIssuer: base});

const make = (pad) => {
  const db = new Map();
  return createSnapshotter({
    fetch: agent.fetch,
    target: createTarget({podRoot: cast.coll.pod, padsPath: 'collective/snapshots/pad/'}),
    store: {get: async (k) => db.get(k), set: async (k, v) => { db.set(k, v); }},
    readPad: async () => pad,
    sourceUrlFor: (id) => `https://pad.example/p/${id}`,
    logger: {info() {}},
  });
};

describe('snapshots on a real pod', () => {
  it('finds the collective pod root by asking the server, from its collective.ttl', async () => {
    // CSS 7's profile has no pim:storage, and profile/ answers 401 to the agent: the walk from
    // collective.ttl is what works.
    expect(await findPodRoot({webId: cast.coll.webId, url: cast.coll.pod + 'collective.ttl', fetch: agent.fetch})).toBe(cast.coll.pod);
  });

  it('the agent writes collective/snapshots/pad/<id>.md; the owner can read it; a second run writes nothing', async () => {
    const pad = {revision: 1, html: '<h1>Weekly</h1>First line'};
    const s = make(pad);
    const first = await s.save('weekly', 'button');
    expect(first).toMatchObject({written: true, url: cast.coll.pod + 'collective/snapshots/pad/weekly.md'});
    const owner = await signIn(base, cast.coll);
    const res = await owner.fetch(first.url);
    expect(res.headers.get('content-type')).toMatch(/text\/markdown/);
    const text = await res.text();
    expect(text).toContain('# Weekly');
    expect(text).toContain('revision: 1');
    expect((await s.save('weekly', 'timer')).written).toBe(false);
    pad.revision = 2; pad.html = '<h1>Weekly</h1>Changed';
    expect((await s.save('weekly', 'timer')).written).toBe(true);
    expect(await (await owner.fetch(first.url)).text()).toContain('Changed');
    await owner.logout();
  });

  it('never touches a member pod: even a hostile pad id lands inside collective/snapshots/pad/', async () => {
    const s = make({revision: 1, html: 'x'});
    const r = await s.save(`../../alice/profile/card`, 'button');
    expect(r.url.startsWith(cast.coll.pod + 'collective/snapshots/pad/')).toBe(true);
    const alice = await signIn(base, cast.alice);
    const card = await (await alice.fetch(cast.alice.webId.split('#')[0])).text();
    expect(card).not.toContain('revision:');
    await alice.logout();
  });

  it('an agent without a rule on collective/snapshots/pad/ cannot write there (the server says no)', async () => {
    const mallory = createAgent({clientId: cast.mallory.id, clientSecret: cast.mallory.secret, oidcIssuer: base});
    const s = createSnapshotter({
      fetch: mallory.fetch, target: createTarget({podRoot: cast.coll.pod, padsPath: 'collective/snapshots/pad/'}),
      store: {get: async () => undefined, set: async () => {}}, readPad: async () => ({revision: 1, html: 'x'}),
      sourceUrlFor: () => 'x', logger: {info() {}},
    });
    await expect(s.save('nope', 'button')).rejects.toThrow(/40[13]/);
  });
});

const {createAclSync} = require('../../plugins/ep_solid_snapshot/lib/acl.js');
const {createRoster} = require('../../plugins/ep_solid_snapshot/lib/roster.js');
const {put, rosterTtl} = await import('./cast.mjs');

describe('sharing: collective/snapshots/pad/.acl follows the roster', () => {
  const roster = createRoster({fetch: agent.fetch, configUrl: cast.coll.pod + 'collective.ttl', ttlMs: 0, staleMs: 0, logger: {warn() {}, error() {}, info() {}}});
  const sync = createAclSync({
    fetch: agent.fetch, target: createTarget({podRoot: cast.coll.pod, padsPath: 'collective/snapshots/pad/'}), agentWebId: cast.agent.webId, owners: [cast.coll.webId], roster,
    logger: {info() {}, warn() {}},
  });
  const readAs = async (person, url) => { const s = await signIn(base, person); const r = await s.fetch(url); await s.logout(); return r.status; };

  it('a member can read a snapshot after the sync, an outsider cannot, the owner and the agent keep control', async () => {
    const file = cast.coll.pod + 'collective/snapshots/pad/weekly.md';
    expect(await readAs(cast.alice, file)).toBe(403); // before: only the owner and the agent
    expect(await sync.run()).toBe('written');
    expect(await readAs(cast.alice, file)).toBe(200);
    expect(await readAs(cast.oriane, file)).toBe(200);
    expect(await readAs(cast.mallory, file)).toBe(403);
    expect(await sync.run()).toBe('unchanged');
    // the agent can still change the file, the owner can still read it
    expect((await agent.fetch(file, {method: 'HEAD'})).status).toBe(200);
    expect(await readAs(cast.coll, file)).toBe(200);
  });

  it('a member removed from the roster loses Read at the next sync', async () => {
    const owner = await signIn(base, cast.coll);
    await put(owner, cast.coll.pod + 'collective/members.ttl', rosterTtl([cast.alice.webId]));
    expect(await sync.run()).toBe('written');
    expect(await readAs(cast.oriane, cast.coll.pod + 'collective/snapshots/pad/weekly.md')).toBe(403);
    expect(await readAs(cast.alice, cast.coll.pod + 'collective/snapshots/pad/weekly.md')).toBe(200);
    await put(owner, cast.coll.pod + 'collective/members.ttl', rosterTtl([cast.alice.webId, cast.oriane.webId]));
    await owner.logout();
  });

  it('does not touch a pod-level ACL or a member pod: it only ever addresses collective/snapshots/pad/.acl', async () => {
    const calls = [];
    const spy = async (u, i) => { calls.push([u, i?.method || 'GET']); return agent.fetch(u, i); };
    const s2 = createAclSync({fetch: spy, target: createTarget({podRoot: cast.coll.pod, padsPath: 'collective/snapshots/pad/'}), agentWebId: cast.agent.webId, owners: [cast.coll.webId], roster, logger: {info() {}, warn() {}}});
    await s2.run();
    for (const [u] of calls.filter(([u]) => u.endsWith('.acl'))) expect(u).toBe(cast.coll.pod + 'collective/snapshots/pad/.acl');
  });
});
