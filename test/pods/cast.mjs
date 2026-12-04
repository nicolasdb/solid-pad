/**
 * The cast, created fresh for each run, set up as the collective's how-to says
 * (solid-backoffice docs/how-to/set-up-a-collective.md):
 *
 *   coll      the collective's own account and pod: config.ttl (public), membres.ttl (owner + agent)
 *   agent     the collective agent: its own account, reads the roster, writes pads/ (phase 3, 4)
 *   alice     a member, listed in membres.ttl
 *   mallory   signed up at the same provider, not listed
 *   oriane    a member on the roster, used to add and remove people
 */
import {Session} from '@inrupt/solid-client-authn-node';

const j = async (res, what) => {
  if (!res.ok) throw new Error(`${what}: ${res.status} ${await res.text()}`);
  return res.json();
};

export const credentialsOf = (name) => ({email: `${name}@t.invalid`, password: `${name}-password`});

export const createPerson = async (base, name) => {
  const index = await j(await fetch(base + '.account/', {headers: {Accept: 'application/json'}}), 'account index');
  const {authorization} = await j(await fetch(index.controls.account.create, {method: 'POST'}), 'create account');
  const token = {Authorization: `CSS-Account-Token ${authorization}`};
  // A GET with a JSON content type and no body makes CSS 7 answer 500.
  const c = (await j(await fetch(base + '.account/', {headers: token}), 'controls')).controls;
  const json = {...token, 'Content-Type': 'application/json'};
  await j(await fetch(c.password.create, {method: 'POST', headers: json, body: JSON.stringify(credentialsOf(name))}), 'password');
  const {pod, webId} = await j(await fetch(c.account.pod, {method: 'POST', headers: json, body: JSON.stringify({name})}), 'pod');
  const {id, secret} = await j(await fetch(c.account.clientCredentials, {method: 'POST', headers: json, body: JSON.stringify({name: `${name}-tests`, webId})}), 'client credentials');
  return {name, webId, pod, id, secret};
};

export const signIn = async (base, person) => {
  const s = new Session({keepAlive: false});
  await s.login({clientId: person.id, clientSecret: person.secret, oidcIssuer: base});
  if (!s.info.isLoggedIn) throw new Error(`${person.name} could not sign in`);
  return s;
};

export const put = async (s, url, body, type = 'text/turtle') => {
  const r = await s.fetch(url, {method: 'PUT', headers: {'Content-Type': type}, body});
  if (!r.ok) throw new Error(`PUT ${url}: ${r.status} ${await r.text()}`);
};

/** Hand-written ACL, one WebID per rule (solid-kit ADR 003 and 006). */
export const acl = (target, container, rules) => [
  '@prefix acl: <http://www.w3.org/ns/auth/acl#>.',
  ...rules.map(([agent, modes], i) => `<#r${i}> a acl:Authorization; ${agent === '*' ? 'acl:agentClass <http://xmlns.com/foaf/0.1/Agent>' : `acl:agent <${agent}>`}; acl:accessTo <${target}>${container ? `; acl:default <${target}>` : ''}; acl:mode ${modes.map((m) => 'acl:' + m).join(', ')}.`),
].join('\n');

export const rosterTtl = (webIds) =>
  `@prefix foaf: <http://xmlns.com/foaf/0.1/>.\n${webIds.length ? `<config.ttl#spike> foaf:member ${webIds.map((w) => `<${w}>`).join(', ')}.` : ''}`;

export const createCast = async (base) => {
  const cast = {};
  for (const n of ['coll', 'agent', 'alice', 'mallory', 'oriane']) cast[n] = await createPerson(base, n);
  const owner = await signIn(base, cast.coll);
  const p = cast.coll.pod;
  await put(owner, p + 'config.ttl', `@prefix sc: <https://w3id.org/solid-collective/vocab#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#spike> a sc:Collective, foaf:Group; foaf:name "Spike"; sc:roster <membres.ttl>.`);
  await put(owner, p + 'config.ttl.acl', acl(p + 'config.ttl', false, [[cast.coll.webId, ['Read', 'Write', 'Control']], ['*', ['Read']]]));
  await put(owner, p + 'membres.ttl', rosterTtl([cast.alice.webId, cast.oriane.webId]));
  await put(owner, p + 'membres.ttl.acl', acl(p + 'membres.ttl', false, [[cast.coll.webId, ['Read', 'Write', 'Control']], [cast.agent.webId, ['Read']]]));
  cast.owner = owner;
  return cast;
};
