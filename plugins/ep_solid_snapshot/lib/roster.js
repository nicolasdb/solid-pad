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
 *  - THE OLD IRI COUNTS (solid-kit ADR 006 §10, as the backoffice's `declaresMembership`): a member
 *    who joined before the collective moved to collective.ttl still says `org:memberOf
 *    <…/config.ttl#name>`, and is a member all the same. See `viaForwardingNote` below.
 *  - One refresh at a time: a burst of sockets must not become a burst of pod reads.
 */
const {resolveCollective, parseRoster, memberOfs, forwardingTarget} = require('./collective');

/** At most this many other `org:memberOf` documents are read for one handshake. */
const MAX_NOTES = 3;

const createRoster = ({fetch, profileFetch, configUrl, collectiveIri, ttlMs = 60_000, staleMs = 600_000,
  noteTimeoutMs = 5_000, now = Date.now, logger = console}) => {
  let good = null; // {members: Set, group: string, movedFrom?: string, name: string, at: number}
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
    good = {members, group: config.group, movedFrom: config.movedFrom, name: config.name, at: now()};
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

  /**
   * The person names the collective by its OLD IRI: one of their other `org:memberOf` values is a
   * forwarding note whose `owl:sameAs` from that very IRI points at the group.
   *
   * What went wrong before (2026-12-07, MoM): a member who joined before the collective moved still
   * said `org:memberOf <…/config.ttl#mom-team>`; he was on the roster and the backoffice showed him
   * MEMBER, but the pad, configured with the NEW IRI, refused him ('no-handshake').
   *
   * The pad is configured with the new IRI only, so it cannot know the old one, and must not guess it
   * from the URL's shape ("/config.ttl#name"). So it follows what the member names, ONE hop.
   * Why this is safe enough:
   *  - It runs only for a WebID already on the roster (isMember/explain check the roster first), so a
   *    stranger cannot make the pad fetch anything.
   *  - The roster, on the collective's pod, still decides. This is only the person's own consent
   *    half: a note anywhere lets a person declare THEIR OWN membership, which a plain memberOf
   *    line already does. It never lets anyone in who is not listed.
   *  - Plain fetch (`profileFetch`), never the agent's token: these are other people's servers.
   *  - Bounded: http(s) only, at most MAX_NOTES documents, each with a timeout, read in parallel;
   *    the note's target is compared, never fetched: no chain, no loop.
   *  - A document that declares a collective is never a note (forwardingTarget), and the sameAs must
   *    be FROM the IRI the member named. Unreadable or odd means not accepted (fail closed).
   * @returns {Promise<{ok: boolean, failed: boolean}>} failed: a read went wrong (not cached)
   */
  const viaForwardingNote = async (named) => {
    const docs = new Map(); // document -> IRIs named in it
    for (const iri of named) {
      let url;
      try { url = new URL(iri); } catch (err) { continue; }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
      const doc = iri.split('#')[0];
      if (!docs.has(doc) && docs.size >= MAX_NOTES) continue;
      docs.set(doc, [...(docs.get(doc) || []), iri]);
    }
    const results = await Promise.all([...docs].map(async ([doc, iris]) => {
      try {
        const res = await profileFetch(doc, {headers: {Accept: 'text/turtle'}, signal: AbortSignal.timeout(noteTimeoutMs)});
        if (!res.ok) throw new Error(`answered ${res.status}`);
        const turtle = await res.text();
        const from = iris.find((iri) => forwardingTarget(turtle, doc, iri) === good.group);
        if (from) logger.info(`ep_solid_collective: ${from} forwards to ${good.group}; the old IRI counts (ADR 006 §10)`);
        return {ok: !!from, failed: false};
      } catch (err) {
        logger.warn(`ep_solid_collective: ${doc} unreadable (${err.message}); not taken as a forwarding note`);
        return {ok: false, failed: true};
      }
    }));
    return {ok: results.some((r) => r.ok), failed: results.some((r) => r.failed)};
  };

  /** The person's half: their profile names the collective. Kept `ttlMs`; a failure is not kept. */
  const handshake = async (webId) => {
    const hit = handshakes.get(webId);
    if (hit && now() - hit.at < ttlMs) return hit.ok;
    try {
      const res = await profileFetch(webId.split('#')[0], {headers: {Accept: 'text/turtle'}});
      if (!res.ok) throw new Error(`answered ${res.status}`);
      const {group, movedFrom} = good;
      const named = memberOfs(await res.text(), webId.split('#')[0], webId);
      // The group, or the old IRI the configured address forwarded from: no extra read.
      if (named.includes(group) || (movedFrom && named.includes(movedFrom))) {
        handshakes.set(webId, {ok: true, at: now()});
        return true;
      }
      const {ok, failed} = await viaForwardingNote(named.filter((iri) => iri !== group));
      if (!failed || ok) handshakes.set(webId, {ok, at: now()});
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
