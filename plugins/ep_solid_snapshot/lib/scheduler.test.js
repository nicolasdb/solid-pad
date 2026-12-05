import {describe, it, expect, vi} from 'vitest';
import {createScheduler} from './scheduler';

const make = (opts = {}) => {
  let clock = 0;
  const timers = [];
  const save = vi.fn(async () => {});
  const s = createScheduler({
    idleMs: 1000, maxWaitMs: 5000, retryMs: 2000, save, now: () => clock,
    setTimer: (fn, ms) => { const t = {fn, at: clock + ms, live: true}; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.live = false; },
    logger: {error() {}, info() {}}, ...opts,
  });
  const advance = async (ms) => {
    clock += ms;
    for (const t of timers.filter((x) => x.live && x.at <= clock)) { t.live = false; t.fn(); }
    await Promise.resolve(); await Promise.resolve();
  };
  return {s, save, advance};
};

describe('scheduler', () => {
  it('saves a pad once it has been quiet', async () => {
    const {s, save, advance} = make();
    s.touch('a');
    await advance(999); expect(save).not.toHaveBeenCalled();
    await advance(1); expect(save).toHaveBeenCalledWith('a', 'timer');
  });
  it('waits while people keep typing, but never past the max wait', async () => {
    const {s, save, advance} = make();
    for (let i = 0; i < 8; i++) { s.touch('a'); await advance(700); }
    expect(save).toHaveBeenCalledTimes(1); // forced at 5000 ms, not postponed for ever
  });
  it('keeps pads apart', async () => {
    const {s, save, advance} = make();
    s.touch('a'); s.touch('b');
    await advance(1000);
    expect(save.mock.calls.map((c) => c[0]).sort()).toEqual(['a', 'b']);
  });
  it('tries again after a failed save, instead of forgetting the change', async () => {
    const {s, save, advance} = make();
    save.mockRejectedValueOnce(new Error('pod down'));
    s.touch('a');
    await advance(1000); expect(save).toHaveBeenCalledTimes(1);
    await advance(2000); expect(save).toHaveBeenCalledTimes(2);
  });
  it('flush saves what is pending (shutdown)', async () => {
    const {s, save} = make();
    s.touch('a'); s.touch('b');
    await s.flush();
    expect(save).toHaveBeenCalledTimes(2);
    expect(s.pending()).toEqual([]);
  });
});
