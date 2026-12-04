'use strict';
// Copied from ep_solid_collective/lib/roster.js (plugins are separate packages; test/copies.test.js keeps them equal).
/**
 * Who is a member right now, read from the collective's pod and kept for a little while.
 *
 * Rules that came from the backoffice and the plan, kept as code:
 *
 *  - UNREADABLE MEANS DENY, never allow (the backoffice: "an unreadable roster means unknown,
 *    never refused" — for a pad, unknown means nobody gets in, because the pad cannot tell).
 *  - The roster is read with the AGENT's fetch: members and applicants may not be able to read it.
 *  - A good roster is kept for `ttlMs`, and, if the pod is down, for at most `staleMs` more.
 *    So an outage does not lock everyone out at once, and a removed person is not let in for long.
 *  - One refresh at a time: a burst of sockets must not become a burst of pod reads.
 */
const {parseCollectiveConfig, parseRoster} = require('./collective');

const createRoster = ({fetch, configUrl, collectiveIri, ttlMs = 60_000, staleMs = 600_000,
  now = Date.now, logger = console}) => {
  let good = null; // {members: Set, at: number}
  let inflight = null;

  const read = async (url) => {
    const res = await fetch(url, {headers: {Accept: 'text/turtle'}});
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res.text();
  };

  const refresh = async () => {
    // The config is read every refresh, not once: its roster address may move.
    const config = parseCollectiveConfig(await read(configUrl), configUrl, collectiveIri);
    const members = new Set(parseRoster(await read(config.roster), config.roster, config.group));
    good = {members, at: now()};
    return good;
  };

  /** The member set, or null when it cannot be known (then nobody is a member). */
  const current = async () => {
    if (good && now() - good.at < ttlMs) return good.members;
    inflight ??= refresh().finally(() => { inflight = null; });
    try {
      return (await inflight).members;
    } catch (err) {
      if (good && now() - good.at < ttlMs + staleMs) {
        logger.warn(`ep_solid_collective: roster unreadable (${err.message}); using the copy from ${Math.round((now() - good.at) / 1000)} s ago`);
        return good.members;
      }
      logger.error(`ep_solid_collective: roster unreadable (${err.message}); denying everyone`);
      return null;
    }
  };

  return {
    current,
    /** True only when the roster was read and lists the WebID. */
    isMember: async (webId) => {
      if (typeof webId !== 'string' || !webId) return false;
      const members = await current();
      return members != null && members.has(webId);
    },
  };
};

module.exports = {createRoster};
