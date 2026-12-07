'use strict';
/**
 * A collective's `collective.ttl` and its roster, read for ONE question: who is on the roster.
 * (solid-kit ADR 006 §10: `<pod>/collective.ttl#<name>` is the description, `collective/members.ttl`
 * the roster. The old `config.ttl` is only a forwarding note, `owl:sameAs`, and is never required.)
 *
 * COPIED, NOT PACKAGED (solid-kit ADR 004) from solid-backoffice `src/lib/collective.ts`
 * (`parseCollectiveConfig`, `parseRoster`), commit 3147a0c, cut down to what a pad needs: the
 * group IRI, the roster address and the name. The rules that matter are kept:
 *
 *  - Both vocabularies are read: `sc:` and the old `hs:` namespace (ADR 006 §7).
 *  - A term given in both namespaces is REFUSED, not merged: which one is meant cannot be told.
 *  - Throws, naming what is wrong, rather than guessing. A guessed roster is a grant to
 *    the wrong people.
 *
 * When the backoffice's parser changes, carry the change here and update the commit above.
 *
 * `forwardingTarget` is copied from the same file at commit bcc7900 (unchanged since 1738312, ADR 006
 * §10), for the handshake of a member whose profile still names the collective's OLD IRI: the
 * backoffice's `declaresMembership` accepts `group` or `movedFrom`, and so does the pad (lib/roster.js).
 */
const {Parser} = require('n3');

const NS = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  sc: 'https://w3id.org/solid-collective/vocab#',
  hsLegacy: 'https://pod.nicolasdb.eu/hyperscope/vocab#',
  org: 'http://www.w3.org/ns/org#',
  owl: 'http://www.w3.org/2002/07/owl#',
};

const parse = (turtle, base) => new Parser({baseIRI: base}).parse(turtle);
const objectsOf = (quads, subject, predicate) =>
  quads.filter((q) => q.subject.value === subject && q.predicate.value === predicate)
      .map((q) => q.object.value);

/**
 * @param {string} turtle
 * @param {string} configUrl address the document was read from (base for relative IRIs)
 * @param {string} [expected] the collective's IRI (`config.ttl#name`), needed when the file
 *   declares several
 * @returns {{configUrl: string, group: string, name: string, roster: string}}
 */
const parseCollectiveConfig = (turtle, configUrl, expected) => {
  let quads;
  try {
    quads = parse(turtle, configUrl);
  } catch (err) {
    throw new Error(`${configUrl} is not valid Turtle: ${err.message}`);
  }
  const typed = (type) => quads
      .filter((q) => q.predicate.value === NS.rdf + 'type' && q.object.value === type)
      .map((q) => q.subject.value);
  const declared = [...new Set([...typed(NS.sc + 'Collective'), ...typed(NS.hsLegacy + 'Collective')])];
  const group = expected ? declared.find((d) => d === expected) : declared[0];
  if (!group) throw new Error(`${configUrl} declares no sc:Collective${expected ? ` named ${expected}` : ''}.`);
  if (!expected && declared.length > 1) {
    throw new Error(`${configUrl} declares several collectives; name one with its IRI.`);
  }
  const now = objectsOf(quads, group, NS.sc + 'roster');
  const before = objectsOf(quads, group, NS.hsLegacy + 'roster');
  if (now.length && before.length) {
    throw new Error(`${configUrl} gives both sc:roster and hs:roster: keep sc:roster only (solid-kit ADR 006 §7).`);
  }
  const rosters = now.length ? now : before;
  if (rosters.length !== 1) throw new Error(`${configUrl}: expected exactly one roster, found ${rosters.length}.`);
  const names = objectsOf(quads, group, NS.foaf + 'name');
  if (names.length !== 1) throw new Error(`${configUrl}: expected exactly one foaf:name, found ${names.length}.`);
  return {configUrl, group, name: names[0], roster: rosters[0]};
};

/** The WebIDs a roster lists as `foaf:member` of the group. */
const parseRoster = (turtle, rosterUrl, group) =>
  objectsOf(parse(turtle, rosterUrl), group, NS.foaf + 'member');

/**
 * The collective's description, found from the address a person was given.
 *
 *  - `url` may carry the collective's IRI as its fragment (`…/collective.ttl#openfab`); an explicit
 *    `expected` wins.
 *  - An OLD link (`…/config.ttl#openfab`) still resolves: if the document declares no collective
 *    but says `<#name> owl:sameAs <…/collective.ttl#name>`, the forwarding is followed ONCE.
 *    A forwarding note that is gone (404) is not our problem: the new address is the one to give.
 *
 * @param {(url: string) => Promise<string>} read fetches a document's Turtle, or throws
 */
const resolveCollective = async (read, url, expected) => {
  const wanted = expected || (url.includes('#') ? url : undefined);
  const docUrl = url.split('#')[0];
  const turtle = await read(docUrl);
  try {
    return parseCollectiveConfig(turtle, docUrl, wanted);
  } catch (err) {
    const from = wanted || undefined;
    const quads = (() => { try { return parse(turtle, docUrl); } catch (e) { return []; } })();
    const forwards = quads.filter((q) => q.predicate.value === NS.owl + 'sameAs' && (!from || q.subject.value === from));
    if (forwards.length !== 1) throw err;
    const target = forwards[0].object.value;
    if (target.split('#')[0] === docUrl) throw err; // forwards to itself: no loop
    // movedFrom: members who have not moved yet still name this old IRI (backoffice `Collective.movedFrom`).
    return {...parseCollectiveConfig(await read(target.split('#')[0]), target.split('#')[0], target),
      movedFrom: forwards[0].subject.value};
  }
};

/** Every `org:memberOf` the WebID's profile declares (throws on bad Turtle). */
const memberOfs = (turtle, profileUrl, webId) =>
  objectsOf(parse(turtle, profileUrl), webId, NS.org + 'memberOf');

/** True when the WebID's profile says it is `org:memberOf` the group: the person's half of the handshake. */
const parseMemberOf = (turtle, profileUrl, webId, group) =>
  memberOfs(turtle, profileUrl, webId).includes(group);

/**
 * Where a forwarding note sends a reader, or null when the document is not one. After a move, the
 * old config.ttl holds only `<config.ttl#name> owl:sameAs <collective.ttl#name>` (ADR 006 §10): no
 * type, no roster. A document that still declares a collective is never a note, whatever else it
 * says. With `expected`, only a sameAs FROM that IRI counts; more than one target is not a note.
 * Copied from solid-backoffice `src/lib/collective.ts` `forwardingTarget`, commit bcc7900.
 */
const forwardingTarget = (turtle, docUrl, expected) => {
  let quads;
  try {
    quads = parse(turtle, docUrl);
  } catch (err) {
    return null;
  }
  const declares = quads.some((q) => q.predicate.value === NS.rdf + 'type' && /Collective$/.test(q.object.value));
  if (declares) return null;
  const targets = [...new Set(quads
      .filter((q) => q.predicate.value === NS.owl + 'sameAs' && (!expected || q.subject.value === expected))
      .map((q) => q.object.value))];
  return targets.length === 1 ? targets[0] : null;
};

module.exports = {NS, parseCollectiveConfig, parseRoster, resolveCollective, memberOfs, parseMemberOf, forwardingTarget};
