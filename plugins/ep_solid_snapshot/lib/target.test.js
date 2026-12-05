import {describe, it, expect} from 'vitest';
import {createTarget} from './target';
import {slugOf} from './slug';

const ROOT = 'https://pod.example/coll/';
const t = createTarget({podRoot: ROOT});

describe('the write target: nothing outside <pod>/pads/', () => {
  it('builds the address of a pad file', () => {
    expect(t.urlFor('notes')).toBe('https://pod.example/coll/pads/notes.md');
  });
  it.each(['../secret', '..', 'a/b', '%2e%2e/x', 'a\\b', 'https://evil.example/x', '/etc/passwd', '', '.hidden', 'a?b', 'a#b', 'x..y'])(
      'refuses the file name %j', (name) => {
        expect(() => t.urlFor(name)).toThrow();
      });
  it('refuses an address on another pod, another host, above or beside pads/', () => {
    expect(() => t.assertInside('https://pod.example/alice/pads/x.md')).toThrow(/outside/);
    expect(() => t.assertInside('https://evil.example/coll/pads/x.md')).toThrow(/outside/);
    expect(() => t.assertInside('https://pod.example/coll/x.md')).toThrow(/outside/);
    expect(() => t.assertInside('https://pod.example/coll/pads/../x.md')).toThrow(/outside/);
    expect(() => t.assertInside('https://pod.example/coll/pads/%2e%2e/x.md')).toThrow(/outside/);
    expect(() => t.assertInside('https://pod.example/coll/padsX/x.md')).toThrow(/outside/);
    expect(() => t.assertInside('https://pod.example/coll/pads/x.md?y=1')).toThrow(/outside/);
  });
  it('refuses a pods root that is not a container and an unsafe pads path', () => {
    expect(() => createTarget({podRoot: 'https://pod.example/coll'})).toThrow(/container/);
    for (const p of ['../pads/', '/pads/', 'pads', 'a//b/', '.pads/']) expect(() => createTarget({podRoot: ROOT, padsPath: p})).toThrow();
  });
});

describe('slugOf: a pad id as a file name', () => {
  it('keeps a safe id', () => expect(slugOf('weekly-notes_2026')).toBe('weekly-notes_2026'));
  it('turns an unsafe id into a readable slug with a hash of the real id', () => {
    expect(slugOf('Réunion du 3/12')).toMatch(/^Reunion-du-3-12-[0-9a-f]{8}$/);
    expect(slugOf('a b')).not.toBe(slugOf('a-b')); // the hash keeps them apart
  });
  it('never yields a path', () => {
    for (const id of ['../../x', '..', 'a/../b', '%2e%2e', '日本語']) expect(slugOf(id)).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
    expect(() => slugOf('')).toThrow();
  });
});
