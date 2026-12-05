import {describe, it, expect, inject} from 'vitest';
import {createRequire} from 'node:module';
import {signIn, put, rosterTtl, setMembership} from './cast.mjs';
const require = createRequire(import.meta.url);
const {createRoster} = require('../../plugins/ep_solid_collective/lib/roster.js');
const {createAgent} = require('../../plugins/ep_solid_collective/lib/agent.js');

const base = inject('base');
const cast = inject('cast');
const quiet = {warn() {}, error() {}, info() {}};
const rosterFor = (who, opts = {}) => createRoster({
  fetch: createAgent({clientId: who.id, clientSecret: who.secret, oidcIssuer: base}).fetch,
  configUrl: cast.coll.pod + 'collective.ttl', logger: quiet, ttlMs: 0, staleMs: 0, ...opts,
});

describe('the roster, read from a real pod with the collective agent', () => {
  it('a member is in, an outsider is out', async () => {
    const r = rosterFor(cast.agent);
    expect(await r.isMember(cast.alice.webId)).toBe(true);
    expect(await r.isMember(cast.mallory.webId)).toBe(false);
  });

  it('an agent that may not read the roster denies everyone (unreadable means deny)', async () => {
    // mallory is a signed-in stranger: collective/members.ttl has no rule for her.
    const r = rosterFor(cast.mallory);
    expect(await r.isMember(cast.alice.webId)).toBe(false);
  });

  it('a removal on the pod is seen on the next read', async () => {
    const owner = await signIn(base, cast.coll);
    const r = rosterFor(cast.agent);
    expect(await r.isMember(cast.oriane.webId)).toBe(true);
    await put(owner, cast.coll.pod + 'collective/members.ttl', rosterTtl([cast.alice.webId]));
    expect(await r.isMember(cast.oriane.webId)).toBe(false);
    expect(await r.isMember(cast.alice.webId)).toBe(true);
    await put(owner, cast.coll.pod + 'collective/members.ttl', rosterTtl([cast.alice.webId, cast.oriane.webId]));
    await owner.logout();
  });
});

describe('the handshake: listed on the roster AND the profile says org:memberOf', () => {
  const group = () => cast.coll.pod + 'collective.ttl#spike';
  const strict = () => rosterFor(cast.agent, {profileFetch: (u, i) => fetch(u, i)});

  it('a listed member whose profile names the collective is in', async () => {
    expect(await strict().isMember(cast.alice.webId)).toBe(true);
  });

  it('a member who removes the line from their own profile is out before the roster changes', async () => {
    await setMembership(base, cast.oriane, group(), false);
    try {
      expect(await strict().isMember(cast.oriane.webId)).toBe(false);
      expect(await rosterFor(cast.agent).isMember(cast.oriane.webId)).toBe(true); // the roster alone would still let her in
    } finally {
      await setMembership(base, cast.oriane, group(), true);
    }
    expect(await strict().isMember(cast.oriane.webId)).toBe(true);
  });

  it('an unreadable profile means not a member', async () => {
    const r = rosterFor(cast.agent, {profileFetch: async () => new Response('no', {status: 503})});
    expect(await r.isMember(cast.alice.webId)).toBe(false);
  });
});
