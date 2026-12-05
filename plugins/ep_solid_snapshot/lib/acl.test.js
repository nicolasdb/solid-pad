import {describe, it, expect, vi} from 'vitest';
import {buildAcl, parseAcl, desiredRules, createAclSync} from './acl';
import {createTarget} from './target';

const POD = 'https://pod.example/coll/';
const C = POD + 'pads/';
const AGENT = POD + 'agent/card#me';
const OWNER = POD + 'profile/card#me';
const A = 'https://a.example/p#me';
const B = 'https://b.example/p#me';

describe('buildAcl / parseAcl', () => {
  it('one WebID per rule, never a group; round-trips', () => {
    const rules = desiredRules({agent: AGENT, owners: [OWNER], members: [A, B]});
    const ttl = buildAcl({container: C, rules});
    expect(ttl).not.toMatch(/agentGroup|agentClass/);
    expect((ttl.match(/acl:agent </g) || []).length).toBe(4);
    const back = parseAcl(ttl, C + '.acl', C);
    expect([...back.get(A)]).toEqual(['Read']);
    expect([...back.get(OWNER)].sort()).toEqual(['Control', 'Read', 'Write']);
  });
  it('refuses to write without a human owner', () => {
    expect(() => desiredRules({agent: AGENT, owners: [], members: [A]})).toThrow(/owner/);
  });
  it('drops roster entries that are not WebIDs', () => {
    expect(desiredRules({agent: AGENT, owners: [OWNER], members: ['javascript:x', 'not a url', A]}).size).toBe(3);
  });
  it.each([
    ['a class', `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#r> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <${C}>; acl:mode acl:Read.`],
    ['a group', `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#r> a acl:Authorization; acl:agentGroup <https://x/g>; acl:accessTo <${C}>; acl:mode acl:Read.`],
    ['another target', `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#r> a acl:Authorization; acl:agent <${A}>; acl:accessTo <${POD}>; acl:mode acl:Read.`],
    ['an origin', `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#r> a acl:Authorization; acl:agent <${A}>; acl:origin <https://x>; acl:accessTo <${C}>; acl:mode acl:Read.`],
    ['two agents in one rule', `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#r> a acl:Authorization; acl:agent <${A}>, <${B}>; acl:accessTo <${C}>; acl:mode acl:Read.`],
    ['Append', `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#r> a acl:Authorization; acl:agent <${A}>; acl:accessTo <${C}>; acl:mode acl:Append.`],
  ])('cannot represent %s: refuses instead of rewriting', (_, ttl) => {
    expect(() => parseAcl(ttl, C + '.acl', C)).toThrow();
  });
});

describe('createAclSync', () => {
  const make = ({members = [A], existing, status = 200} = {}) => {
    const state = {acl: existing ?? buildAcl({container: C, rules: desiredRules({agent: AGENT, owners: [OWNER], members: []})}), etag: '"1"'};
    const fetch = vi.fn(async (url, init = {}) => {
      if (init.method === 'PUT') { state.acl = init.body; state.etag = '"2"'; state.lastPut = init; return new Response('', {status: 201}); }
      return new Response(state.acl, {status, headers: {etag: state.etag}});
    });
    const logger = {info() {}, warn: vi.fn(), error() {}};
    const sync = createAclSync({fetch, target: createTarget({podRoot: POD}), agentWebId: AGENT, owners: [OWNER], roster: {current: async () => (members && new Set(members))}, logger});
    return {sync, fetch, state, logger};
  };
  it('adds a member, with If-Match', async () => {
    const {sync, state} = make();
    expect(await sync.run()).toBe('written');
    expect(state.lastPut.headers['If-Match']).toBe('"1"');
    expect(state.acl).toContain(`acl:agent <${A}>`);
  });
  it('writes nothing when the ACL already matches the roster', async () => {
    const {sync, fetch} = make({existing: buildAcl({container: C, rules: desiredRules({agent: AGENT, owners: [OWNER], members: [A]})})});
    expect(await sync.run()).toBe('unchanged');
    expect(fetch.mock.calls.some(([, i]) => i?.method === 'PUT')).toBe(false);
  });
  it('removes a member who left the roster', async () => {
    const {sync, state} = make({members: [], existing: buildAcl({container: C, rules: desiredRules({agent: AGENT, owners: [OWNER], members: [A]})})});
    await sync.run();
    expect(state.acl).not.toContain(A);
    expect(state.acl).toContain(OWNER);
  });
  it('leaves the ACL alone when the roster is unreadable (never widen, never strip on a guess)', async () => {
    const {sync, fetch, logger} = make({members: null});
    expect(await sync.run()).toBe('skipped');
    expect(fetch).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });
  it('refuses to rewrite an ACL a human wrote with something we cannot represent', async () => {
    const {sync, fetch} = make({existing: `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#r> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <${C}>; acl:mode acl:Read.`});
    await expect(sync.run()).rejects.toThrow(/refusing to rewrite/);
    expect(fetch.mock.calls.some(([, i]) => i?.method === 'PUT')).toBe(false);
  });
  it('says what to do when the folder has no .acl yet', async () => {
    const {sync} = make({status: 404});
    await expect(sync.run()).rejects.toThrow(/set-up-a-pad/);
  });
});
