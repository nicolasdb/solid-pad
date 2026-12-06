import {describe, it, expect, vi, beforeEach} from 'vitest';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const hooks = require('./index.js');

const ALICE = 'https://a.example/p#me';
const rosterOf = (...ids) => ({isMember: async (w) => ids.includes(w)});
const req = (username) => ({path: '/p/x', session: username ? {user: {username}} : {}});
const socket = (username) => ({disconnect: vi.fn(), client: {request: {session: username ? {user: {username}} : {}}}});

describe('authorize', () => {
  beforeEach(() => hooks._setRoster(rosterOf(ALICE)));
  it('admits a member, refuses an outsider and an anonymous request', async () => {
    expect(await hooks.authorize('authorize', {req: req(ALICE)})).toEqual([true]);
    expect(await hooks.authorize('authorize', {req: req('https://m.example/p#me')})).toEqual([false]);
    expect(await hooks.authorize('authorize', {req: req(null)})).toEqual([false]);
  });
  it('refuses everyone when not configured (fail closed)', async () => {
    hooks._setRoster(null);
    expect(await hooks.authorize('authorize', {req: req(ALICE)})).toEqual([false]);
  });
});

describe('handleMessage: the websocket is not authorized by Etherpad, so this is the gate', () => {
  it('lets a member through', async () => {
    hooks._setRoster(rosterOf(ALICE));
    const s = socket(ALICE);
    expect(await hooks.handleMessage('handleMessage', {socket: s})).toBeUndefined();
    expect(s.disconnect).not.toHaveBeenCalled();
  });
  it('drops the message and closes the socket of a member removed mid-session', async () => {
    hooks._setRoster(rosterOf());
    const s = socket(ALICE);
    expect(await hooks.handleMessage('handleMessage', {socket: s})).toBeNull();
    expect(s.disconnect).toHaveBeenCalledWith(true);
  });
});

describe('authzFailure: a refused, signed-in person sees who and why (not a bare "Forbidden")', () => {
  const res = () => ({statusCode: 200, body: '', redirected: null,
    status(s) { this.statusCode = s; return this; }, set() { return this; }, type() { return this; },
    send(b) { this.body = b; return this; }, redirect(s, u) { this.statusCode = s; this.redirected = u; }});
  const reqAs = (username, extra = {}) => ({path: '/p/x', originalUrl: '/p/x', headers: {'accept-language': 'fr'},
    session: {user: {username}, ep_solid_oidc: {userinfo: {iss: 'https://pod.example/'}}}, ...extra});
  it('answers 403 with the WebID, the reason and a switch-account form', async () => {
    hooks._setRoster({isMember: async () => false, explain: async () => ({status: 'not-listed', name: 'OpenFab'})});
    const r = res();
    expect(await hooks.authzFailure('authzFailure', {req: reqAs('https://org.example/card#me'), res: r})).toEqual([true]);
    expect(r.statusCode).toBe(403);
    expect(r.body).toContain('https://org.example/card#me');
    expect(r.body).toContain('OpenFab');
    expect(r.body).toContain('href="/ep_solid_oidc/logout?switch=1"');
  });
  it('says the roster is unreadable when there is no roster at all', async () => {
    hooks._setRoster(null);
    const r = res();
    await hooks.authzFailure('authzFailure', {req: reqAs(ALICE), res: r});
    expect(r.body).toContain('ne peut pas être lue');
  });
  it('sends a member admitted in the meantime round again', async () => {
    hooks._setRoster({isMember: async () => true, explain: async () => ({status: 'member', name: 'X'})});
    const r = res();
    await hooks.authzFailure('authzFailure', {req: reqAs(ALICE), res: r});
    expect([r.statusCode, r.redirected]).toEqual([303, '/p/x']);
  });
  it('leaves nobody-signed-in and /admin to Etherpad', async () => {
    hooks._setRoster(rosterOf());
    expect(await hooks.authzFailure('authzFailure', {req: {path: '/p/x', session: {}}, res: res()})).toBeUndefined();
    expect(await hooks.authzFailure('authzFailure', {req: reqAs(ALICE, {path: '/admin/'}), res: res()})).toBeUndefined();
  });
});
