import {describe, it, expect, inject} from 'vitest';
import {createRequire} from 'node:module';
import {signIn, put, rosterTtl} from './cast.mjs';
const require = createRequire(import.meta.url);
const {createRoster} = require('../../plugins/ep_solid_collective/lib/roster.js');
const {createAgent} = require('../../plugins/ep_solid_collective/lib/agent.js');

const base = inject('base');
const cast = inject('cast');
const quiet = {warn() {}, error() {}, info() {}};
const rosterFor = (who, opts = {}) => createRoster({
  fetch: createAgent({clientId: who.id, clientSecret: who.secret, oidcIssuer: base}).fetch,
  configUrl: cast.coll.pod + 'config.ttl', logger: quiet, ttlMs: 0, staleMs: 0, ...opts,
});

describe('the roster, read from a real pod with the collective agent', () => {
  it('a member is in, an outsider is out', async () => {
    const r = rosterFor(cast.agent);
    expect(await r.isMember(cast.alice.webId)).toBe(true);
    expect(await r.isMember(cast.mallory.webId)).toBe(false);
  });

  it('an agent that may not read the roster denies everyone (unreadable means deny)', async () => {
    // mallory is a signed-in stranger: membres.ttl has no rule for her.
    const r = rosterFor(cast.mallory);
    expect(await r.isMember(cast.alice.webId)).toBe(false);
  });

  it('a removal on the pod is seen on the next read', async () => {
    const owner = await signIn(base, cast.coll);
    const r = rosterFor(cast.agent);
    expect(await r.isMember(cast.oriane.webId)).toBe(true);
    await put(owner, cast.coll.pod + 'membres.ttl', rosterTtl([cast.alice.webId]));
    expect(await r.isMember(cast.oriane.webId)).toBe(false);
    expect(await r.isMember(cast.alice.webId)).toBe(true);
    await put(owner, cast.coll.pod + 'membres.ttl', rosterTtl([cast.alice.webId, cast.oriane.webId]));
    await owner.logout();
  });
});
