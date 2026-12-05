import {describe, it, expect, vi} from 'vitest';
import {createSnapshotter} from './snapshot';
import {createTarget} from './target';

const make = (over = {}) => {
  const db = new Map();
  const fetch = vi.fn(async () => new Response('', {status: 201}));
  const pad = {revision: 3, html: '<h1>T</h1>hello'};
  const s = createSnapshotter({
    fetch, target: createTarget({podRoot: 'https://pod.example/coll/'}),
    store: {get: async (k) => db.get(k), set: async (k, v) => { db.set(k, v); }},
    readPad: async () => pad, sourceUrlFor: (id) => `https://pad.example/p/${id}`,
    now: () => new Date('2026-12-04T16:00:00Z'), logger: {info() {}}, ...over,
  });
  return {s, fetch, db, pad};
};

describe('snapshotter', () => {
  it('writes Markdown with a header to pads/<id>.md as text/markdown', async () => {
    const {s, fetch} = make();
    const r = await s.save('notes', 'button', 'https://a.example/p#me');
    expect(r).toMatchObject({written: true, url: 'https://pod.example/coll/pads/notes.md', revision: 3});
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://pod.example/coll/pads/notes.md');
    expect(init.method).toBe('PUT');
    expect(init.headers['Content-Type']).toBe('text/markdown');
    expect(init.body).toContain('source: "https://pad.example/p/notes"');
    expect(init.body).toContain('# T');
    expect(init.body).not.toContain('saved-by'); // off by default: it would publish who typed
  });
  it('a second run with no change writes nothing', async () => {
    const {s, fetch} = make();
    await s.save('notes', 'timer');
    expect((await s.save('notes', 'timer')).written).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('writes again when the revision moved', async () => {
    const {s, fetch, pad} = make();
    await s.save('notes', 'timer');
    pad.revision = 4;
    expect((await s.save('notes', 'timer')).written).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('does not mark a revision saved when the PUT failed, so it is retried', async () => {
    const {s, fetch} = make();
    fetch.mockResolvedValueOnce(new Response('no', {status: 500}));
    await expect(s.save('notes', 'timer')).rejects.toThrow(/500/);
    expect((await s.save('notes', 'timer')).written).toBe(true);
  });
  it('names the saving member only when asked', async () => {
    const {s, fetch} = make({includeSavedBy: true});
    await s.save('notes', 'button', 'https://a.example/p#me');
    expect(fetch.mock.calls[0][1].body).toContain('saved-by: "https://a.example/p#me"');
  });
  it('can only write inside the target, whatever the pad id', async () => {
    const {s, fetch} = make();
    for (const id of ['../../alice/x', 'a/b', 'https://evil.example/x']) {
      await s.save(id, 'timer');
    }
    for (const [url] of fetch.mock.calls) expect(url).toMatch(/^https:\/\/pod\.example\/coll\/pads\/[A-Za-z0-9_-]+\.md$/);
  });
});
