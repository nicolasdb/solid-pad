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
 *  - MEMBERSHIP IS A HANDSHAKE (solid-kit ADR 006): listed on the roster AND the person's own profile
 *    says `org:memberOf` the collective. Whoever leaves removes that line and is out at the next
 *    check, before the roster is even edited. Asked only when `profileFetch` is given (the
 *    sharing sync needs the roster alone); an unreadable profile means NOT a member. The profile
 *    is fetched with `profileFetch`, which must NOT carry the agent's token: it goes to the
 *    member's own server.
 *  - One refresh at a time: a burst of sockets must not become a burst of pod reads.
 */
const {resolveCollective, parseRoster, parseMemberOf} = require('./collective');

const createRoster = ({fetch, profileFetch, configUrl, collectiveIri, ttlMs = 60_000, staleMs = 600_000,
  now = Date.now, logger = console}) => {
  let good = null; // {members: Set, group: string, name: string, at: number}
  const handshakes = new Map(); // webId -> {ok: boolean, at: number}
  let inflight = null;

  const read = async (url) => {
    const res = await fetch(url, {headers: {Accept: 'text/turtle'}});
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res.text();
  };

  const refresh = async () => {
    // The description is read every refresh, not once: its roster address may move.
    const config = await resolveCollective(read, configUrl, collectiveIri);
    const members = new Set(parseRoster(await read(config.roster), config.roster, config.group));
    good = {members, group: config.group, name: config.name, at: now()};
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

  /** The person's half: their profile names the collective. Kept `ttlMs`; a failure is not kept. */
  const handshake = async (webId) => {
    const hit = handshakes.get(webId);
    if (hit && now() - hit.at < ttlMs) return hit.ok;
    try {
      const res = await profileFetch(webId.split('#')[0], {headers: {Accept: 'text/turtle'}});
      if (!res.ok) throw new Error(`answered ${res.status}`);
      const ok = parseMemberOf(await res.text(), webId.split('#')[0], webId, good.group);
      handshakes.set(webId, {ok, at: now()});
      return ok;
    } catch (err) {
      logger.warn(`ep_solid_collective: profile of ${webId} unreadable (${err.message}); not a member`);
      return false;
    }
  };

  return {
    current,
    /** True only when the roster was read and lists the WebID (and, when asked, the profile agrees). */
    isMember: async (webId) => {
      if (typeof webId !== 'string' || !webId) return false;
      const members = await current();
      if (members == null || !members.has(webId)) return false;
      return profileFetch ? handshake(webId) : true;
    },
    /**
     * Why a WebID is in or out, for the refusal page (the first sign-in at OpenFab, 2026-12-06,
     * ended on Etherpad's bare "Forbidden" with the organisation's WebID, and no way to tell why).
     * Same checks and caches as isMember. status: 'member' | 'not-listed' | 'no-handshake'
     * (listed, but the profile does not say org:memberOf, or cannot be read) | 'unknown' (roster unreadable).
     */
    explain: async (webId) => {
      if (typeof webId !== 'string' || !webId) return {status: 'not-listed'};
      const members = await current();
      if (members == null) return {status: 'unknown'};
      const name = good.name;
      if (!members.has(webId)) return {status: 'not-listed', name};
      if (profileFetch && !(await handshake(webId))) return {status: 'no-handshake', name};
      return {status: 'member', name};
    },
  };
};

module.exports = {createRoster};
