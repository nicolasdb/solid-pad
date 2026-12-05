'use strict';
/**
 * When to save. A pad that changed is saved once it has been quiet for `idleMs`, and at the
 * latest `maxWaitMs` after its first unsaved change, so continuous editing still produces a
 * snapshot. A save that fails is tried again after `retryMs`, not forgotten.
 * Timers and the clock are injected so the rules are tested without waiting.
 */
const createScheduler = ({idleMs, maxWaitMs, retryMs = 60_000, save, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, logger = console}) => {
  const pads = new Map(); // padId -> {firstChange, timer}

  const run = async (padId) => {
    const entry = pads.get(padId);
    if (!entry) return;
    clearTimer(entry.timer);
    pads.delete(padId);
    try {
      await save(padId, 'timer');
    } catch (err) {
      logger.error(`ep_solid_snapshot: saving ${padId} failed (${err.message}); trying again`);
      touch(padId, retryMs);
    }
  };

  function touch(padId, delay) {
    const t = now();
    const entry = pads.get(padId) || {firstChange: t, timer: null};
    clearTimer(entry.timer);
    const wait = Math.max(0, Math.min(delay ?? idleMs, entry.firstChange + maxWaitMs - t));
    entry.timer = setTimer(() => { run(padId); }, wait);
    if (entry.timer && entry.timer.unref) entry.timer.unref();
    pads.set(padId, entry);
  }

  return {
    touch: (padId) => touch(padId),
    /** Save everything pending now (shutdown). */
    flush: async () => { await Promise.all([...pads.keys()].map((id) => run(id))); },
    pending: () => [...pads.keys()],
  };
};

module.exports = {createScheduler};
