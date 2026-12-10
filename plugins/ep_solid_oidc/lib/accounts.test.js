import {describe, it, expect} from 'vitest';
import {createRequire} from 'node:module';
const a = createRequire(import.meta.url)('./accounts.js');

const A = 'https://pod.example/alice/profile/card#me';
const B = 'https://pod.example/bob/profile/card#me';

describe('parse: what localStorage holds is checked on every read', () => {
  it('keeps valid entries in order', () => {
    const raw = JSON.stringify([{webId: A, name: 'Alice', last: 2}, {webId: B, name: 'Bob', last: 1}]);
    expect(a.parse(raw)).toEqual([{webId: A, name: 'Alice', last: 2}, {webId: B, name: 'Bob', last: 1}]);
  });
  it('a corrupt or missing value is an empty list', () => {
    for (const raw of [null, '', '{', 'null', '42', '{"webId":"x"}', '"text"']) expect(a.parse(raw)).toEqual([]);
  });
  it('drops entries that are not http(s) WebIDs, too long, or with credentials', () => {
    const raw = JSON.stringify([
      {webId: 'javascript:alert(1)', name: 'x'},
      {webId: 'not a url'},
      {webId: 'https://u:p@pod.example/x#me'},
      {webId: 'https://pod.example/' + 'a'.repeat(600)},
      null, 'string', 7,
      {webId: A, name: 'Alice', last: 1},
    ]);
    expect(a.parse(raw).map((e) => e.webId)).toEqual([A]);
  });
  it('cleans names and times, dedupes and caps at MAX', () => {
    const raw = JSON.stringify([
      {webId: A, name: {evil: 1}, last: 'yesterday'},
      {webId: A, name: 'dup'},
      {webId: B, name: 'n'.repeat(500), last: 3},
      ...Array.from({length: 10}, (_, i) => ({webId: `https://p${i}.example/profile/card#me`})),
    ]);
    const list = a.parse(raw);
    expect(list).toHaveLength(a.MAX);
    expect(list[0]).toEqual({webId: A, name: '', last: 0});
    expect(list[1].name.length).toBeLessThanOrEqual(120);
  });
});

describe('record and forget', () => {
  it('puts the WebID first, without a duplicate, and keeps at most MAX', () => {
    let list = [];
    list = a.record(list, A, 'Alice', 1);
    list = a.record(list, B, 'Bob', 2);
    list = a.record(list, A, 'Alice', 3);
    expect(list.map((e) => e.webId)).toEqual([A, B]);
    expect(list[0].last).toBe(3);
    for (let i = 0; i < 10; i++) list = a.record(list, `https://p${i}.example/profile/card#me`, '', 10 + i);
    expect(list).toHaveLength(a.MAX);
    expect(list[0].webId).toBe('https://p9.example/profile/card#me');
  });
  it('ignores a value that is not a WebID (a forged data-webid)', () => {
    expect(a.record([], 'javascript:alert(1)', 'x', 1)).toEqual([]);
  });
  it('forget removes only that WebID', () => {
    const list = a.record(a.record([], A, 'Alice', 1), B, 'Bob', 2);
    expect(a.forget(list, A).map((e) => e.webId)).toEqual([B]);
  });
});

describe('links and words', () => {
  // The common case is two WebIDs of one account at the same provider (2026-12-10): without
  // prompt=consent CSS reuses the WebID it remembers instead of the one clicked.
  it('signs in as that WebID, always with prompt=consent', () => {
    expect(a.loginHref(A)).toBe('/ep_solid_oidc/login?issuer=https%3A%2F%2Fpod.example%2Falice%2Fprofile%2Fcard%23me&prompt=consent');
  });
  it('shortWebId matches the chip', () => {
    expect(a.shortWebId(A)).toBe('pod.example/alice');
    expect(a.shortWebId('https://id.syntonie.be/profile/card#me')).toBe('id.syntonie.be');
  });
  it('words follow the page language, English by default', () => {
    expect(a.wordsFor('fr-BE').forget).toBe('Oublier');
    expect(a.wordsFor('nl').forget).toBe('Vergeten');
    expect(a.wordsFor('de').forget).toBe('Forget');
    expect(a.wordsFor(undefined).forget).toBe('Forget');
  });
});
