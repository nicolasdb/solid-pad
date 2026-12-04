'use strict';
// Copied from ep_solid_collective/lib/collective.js (plugins are separate packages; test/copies.test.js keeps them equal).
/**
 * A collective's `config.ttl` and `membres.ttl`, read for ONE question: who is on the roster.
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
 */
const {Parser} = require('n3');

const NS = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  sc: 'https://w3id.org/solid-collective/vocab#',
  hsLegacy: 'https://pod.nicolasdb.eu/hyperscope/vocab#',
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

module.exports = {NS, parseCollectiveConfig, parseRoster};
