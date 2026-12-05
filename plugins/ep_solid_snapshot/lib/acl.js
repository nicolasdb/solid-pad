'use strict';
/**
 * Who may read the snapshots: `<snapshot folder>/.acl`, kept in step with the roster.
 *
 * Rules from solid-kit ADR 003 and 006, kept as code:
 *  - WAC, hand-written Turtle, ONE WEBID PER RULE, never a group (ACP ignores groups silently).
 *    Membership grants nothing by itself: this file is the only place a member's Read comes from.
 *  - Conditional write (`If-Match`), so two writers cannot overwrite each other.
 *  - A REFUSAL, never a rewrite, when the existing .acl holds anything we cannot represent
 *    (a class, a group, another target, an origin): a human put it there for a reason.
 *  - At least one HUMAN owner keeps Control: the agent holds Control on the snapshot folder only to keep this
 *    file in step, and must never be the only one who can change it.
 *
 * What is written: the agent (Read, Write, Control), each owner (Read, Write, Control), each
 * member (Read). All on the folder and, by acl:default, on everything in it.
 */
const {Parser} = require('n3');

const ACL = 'http://www.w3.org/ns/auth/acl#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const MODES = ['Read', 'Write', 'Control'];

class Unrepresentable extends Error {}

const isWebId = (w) => { try { return ['http:', 'https:'].includes(new URL(w).protocol); } catch { return false; } };

/** @returns {Map<string, Set<string>>} WebID → modes, the desired state */
const desiredRules = ({agent, owners, members}) => {
  if (!owners.length) throw new Error('refusing to write an ACL with no human owner who keeps Control');
  const rules = new Map();
  const add = (w, modes) => { const s = rules.get(w) || new Set(); modes.forEach((m) => s.add(m)); rules.set(w, s); };
  for (const o of owners) add(o, MODES);
  add(agent, MODES);
  for (const m of members) if (isWebId(m)) add(m, ['Read']);
  return rules;
};

const buildAcl = ({container, rules}) => {
  const lines = ['@prefix acl: <http://www.w3.org/ns/auth/acl#>.', '# Written by ep_solid_snapshot from the collective roster. One WebID per rule; edit the roster, not this file.'];
  [...rules.keys()].sort().forEach((webId, i) => {
    const modes = MODES.filter((m) => rules.get(webId).has(m)).map((m) => `acl:${m}`).join(', ');
    lines.push(`<#r${i}> a acl:Authorization; acl:agent <${webId}>; acl:accessTo <${container}>; acl:default <${container}>; acl:mode ${modes}.`);
  });
  return lines.join('\n') + '\n';
};

/** The rules of an existing .acl, or Unrepresentable. */
const parseAcl = (turtle, aclUrl, container) => {
  const quads = new Parser({baseIRI: aclUrl}).parse(turtle);
  const subjects = new Set(quads.filter((q) => q.predicate.value === RDF_TYPE && q.object.value === ACL + 'Authorization').map((q) => q.subject.value));
  const rules = new Map();
  for (const q of quads) {
    if (!subjects.has(q.subject.value) && q.predicate.value.startsWith(ACL)) throw new Unrepresentable(`${q.subject.value} is not an acl:Authorization`);
  }
  for (const s of subjects) {
    const own = quads.filter((q) => q.subject.value === s);
    const of = (p) => own.filter((q) => q.predicate.value === ACL + p).map((q) => q.object.value);
    const extra = own.filter((q) => ![RDF_TYPE, ACL + 'agent', ACL + 'accessTo', ACL + 'default', ACL + 'mode'].includes(q.predicate.value));
    if (extra.length) throw new Unrepresentable(`rule ${s} uses ${extra[0].predicate.value}`);
    const agents = of('agent');
    if (agents.length !== 1) throw new Unrepresentable(`rule ${s} does not name exactly one agent`);
    if (of('accessTo').some((t) => t !== container) || of('default').some((t) => t !== container)) throw new Unrepresentable(`rule ${s} targets something other than ${container}`);
    const modes = of('mode').map((m) => m.replace(ACL, ''));
    if (!modes.length || modes.some((m) => !MODES.includes(m))) throw new Unrepresentable(`rule ${s} has modes we do not write`);
    const set = rules.get(agents[0]) || new Set();
    modes.forEach((m) => set.add(m));
    rules.set(agents[0], set);
  }
  return rules;
};

const sameRules = (a, b) => a.size === b.size && [...a].every(([w, modes]) => b.has(w) && modes.size === b.get(w).size && [...modes].every((m) => b.get(w).has(m)));

const createAclSync = ({fetch, target, agentWebId, owners, roster, logger = console}) => {
  const container = target.container;
  const aclUrl = container + '.acl';

  /** @returns {Promise<'written'|'unchanged'|'skipped'>} */
  const run = async () => {
    const members = await roster.current();
    if (members == null) { logger.warn('ep_solid_snapshot: roster unreadable; leaving the ACL as it is'); return 'skipped'; }
    target.assertInside(aclUrl);
    const desired = desiredRules({agent: agentWebId, owners, members: [...members]});

    const res = await fetch(aclUrl, {headers: {Accept: 'text/turtle'}});
    if (res.status === 404) throw new Error(`${container} has no .acl: the owner creates the folder and its first .acl (docs/how-to/set-up-a-pad.md)`);
    if (!res.ok) throw new Error(`GET ${aclUrl} answered ${res.status}`);
    const etag = res.headers.get('etag');
    if (!etag) throw new Error('the server gave no ETag for the .acl: cannot write it conditionally');
    let current;
    try {
      current = parseAcl(await res.text(), aclUrl, container);
    } catch (err) {
      if (err instanceof Unrepresentable) throw new Error(`refusing to rewrite ${aclUrl}: ${err.message}`);
      throw err;
    }
    // The agent must still be able to keep the file in step after this write, and a human too.
    if (sameRules(current, desired)) return 'unchanged';

    const put = await fetch(aclUrl, {method: 'PUT', headers: {'Content-Type': 'text/turtle', 'If-Match': etag}, body: buildAcl({container, rules: desired})});
    if (!put.ok) throw new Error(`PUT ${aclUrl} answered ${put.status}`);
    logger.info(`ep_solid_snapshot: ${container}.acl now lists ${[...members].filter(isWebId).length} member(s)`);
    return 'written';
  };

  return {run};
};

module.exports = {buildAcl, parseAcl, desiredRules, createAclSync, Unrepresentable};
