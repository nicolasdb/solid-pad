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
    target: createTarget({podRoot: cast.coll.pod}),
    store: {get: async (k) => db.get(k), set: async (k, v) => { db.set(k, v); }},
    readPad: async () => pad,
    sourceUrlFor: (id) => `https://pad.example/p/${id}`,
    logger: {info() {}},
  });
};

describe('snapshots on a real pod', () => {
  it('finds the collective pod root by asking the server, from its config.ttl', async () => {
    // CSS 7's profile has no pim:storage, and profile/ answers 401 to the agent: the walk from
    // config.ttl is what works.
    expect(await findPodRoot({webId: cast.coll.webId, url: cast.coll.pod + 'config.ttl', fetch: agent.fetch})).toBe(cast.coll.pod);
  });

  it('the agent writes pads/<id>.md; the owner can read it; a second run writes nothing', async () => {
    const pad = {revision: 1, html: '<h1>Weekly</h1>First line'};
    const s = make(pad);
    const first = await s.save('weekly', 'button');
    expect(first).toMatchObject({written: true, url: cast.coll.pod + 'pads/weekly.md'});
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

  it('never touches a member pod: even a hostile pad id lands inside pads/', async () => {
    const s = make({revision: 1, html: 'x'});
    const r = await s.save(`../../alice/profile/card`, 'button');
    expect(r.url.startsWith(cast.coll.pod + 'pads/')).toBe(true);
    const alice = await signIn(base, cast.alice);
    const card = await (await alice.fetch(cast.alice.webId.split('#')[0])).text();
    expect(card).not.toContain('revision:');
    await alice.logout();
  });

  it('an agent without a rule on pads/ cannot write there (the server says no)', async () => {
    const mallory = createAgent({clientId: cast.mallory.id, clientSecret: cast.mallory.secret, oidcIssuer: base});
    const s = createSnapshotter({
      fetch: mallory.fetch, target: createTarget({podRoot: cast.coll.pod}),
      store: {get: async () => undefined, set: async () => {}}, readPad: async () => ({revision: 1, html: 'x'}),
      sourceUrlFor: () => 'x', logger: {info() {}},
    });
    await expect(s.save('nope', 'button')).rejects.toThrow(/40[13]/);
  });
});
