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
