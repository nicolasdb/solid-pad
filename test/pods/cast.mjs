/**
 * The cast, created fresh for each run, set up as the collective's how-to says
 * (solid-backoffice docs/how-to/set-up-a-collective.md):
 *
 *   coll      the collective's own account and pod: collective.ttl (public), collective/members.ttl (owner + agent)
 *   agent     the collective agent: a WebID in the collective pod (agent/card#me), linked to its account;
 *             reads the roster, writes collective/snapshots/pad/ (phase 3), controls collective/snapshots/pad/.acl (phase 4)
 *   alice     a member, listed in collective/members.ttl
 *   mallory   signed up at the same provider, not listed
 *   oriane    a member on the roster, used to add and remove people
 */
import {Session} from '@inrupt/solid-client-authn-node';

const j = async (res, what) => {
  if (!res.ok) throw new Error(`${what}: ${res.status} ${await res.text()}`);
  return res.json();
};

export const credentialsOf = (name) => ({email: `${name}@t.invalid`, password: `${name}-password`});

/** Account controls for one account, from its password login. */
const accountOf = async (base, name) => {
  const index = await j(await fetch(base + '.account/', {headers: {Accept: 'application/json'}}), 'account index');
  const {authorization} = await j(await fetch(index.controls.password.login, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(credentialsOf(name)),
  }), 'login');
  const token = {Authorization: `CSS-Account-Token ${authorization}`};
  const controls = (await j(await fetch(base + '.account/', {headers: token}), 'controls')).controls;
  return {token, json: {...token, 'Content-Type': 'application/json'}, controls};
};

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
  `@prefix foaf: <http://xmlns.com/foaf/0.1/>.\n${webIds.length ? `<../collective.ttl#spike> foaf:member ${webIds.map((w) => `<${w}>`).join(', ')}.` : ''}`;

/**
 * The collective's agent, as the how-to has it: a WebID INSIDE the collective's pod
 * (`<pod>agent/card#me`), linked to the collective's own account, with its own client credentials.
 * It is not the owner: it gets only the rules the owner writes for it.
 */
const createAgent = async (base, coll, owner) => {
  const webId = coll.pod + 'agent/card#me';
  await put(owner, coll.pod + 'agent/card', `@prefix foaf: <http://xmlns.com/foaf/0.1/>. @prefix solid: <http://www.w3.org/ns/solid/terms#>.
<#me> a foaf:Agent; foaf:name "Spike agent"; solid:oidcIssuer <${base}>.`);
  await put(owner, coll.pod + 'agent/card.acl', acl(coll.pod + 'agent/card', false, [[coll.webId, ['Read', 'Write', 'Control']], ['*', ['Read']]]));
  const {json, controls} = await accountOf(base, 'coll');
  // CSS makes you prove you own a WebID document: the first POST fails and its error names a
  // token to write into the document; the second POST then succeeds (found in the cast build).
  const profile = (extra = '') => `@prefix foaf: <http://xmlns.com/foaf/0.1/>. @prefix solid: <http://www.w3.org/ns/solid/terms#>.
<#me> a foaf:Agent; foaf:name "Spike agent"; solid:oidcIssuer <${base}>${extra}.`;
  const link = () => fetch(controls.account.webId, {method: 'POST', headers: json, body: JSON.stringify({webId})});
  let res = await link();
  if (res.status === 400) {
    const token = /oidcIssuerRegistrationToken> \\"([^\\"]+)\\"/.exec(await res.text())?.[1];
    if (!token) throw new Error('link agent WebID: no verification token in the answer');
    await put(owner, coll.pod + 'agent/card', profile(`; solid:oidcIssuerRegistrationToken "${token}"`));
    res = await link();
  }
  await j(res, 'link agent WebID');
  await put(owner, coll.pod + 'agent/card', profile());
  const {id, secret} = await j(await fetch(controls.account.clientCredentials, {method: 'POST', headers: json, body: JSON.stringify({name: 'agent-tests', webId})}), 'agent client credentials');
  return {name: 'agent', webId, pod: coll.pod, id, secret};
};

/** A member adds (or removes) `org:memberOf` on their own profile: what joining and leaving look like. */
export const setMembership = async (base, person, group, on) => {
  const me = await signIn(base, person);
  const triple = `<${person.webId}> <http://www.w3.org/ns/org#memberOf> <${group}>`;
  const res = await me.fetch(person.webId.split('#')[0], {
    method: 'PATCH', headers: {'Content-Type': 'application/sparql-update'},
    body: on ? `INSERT DATA { ${triple} }` : `DELETE DATA { ${triple} }`,
  });
  await me.logout().catch(() => {});
  if (!res.ok) throw new Error(`membership ${on ? 'add' : 'remove'} for ${person.name}: ${res.status} ${await res.text()}`);
};

export const createCast = async (base) => {
  const cast = {};
  for (const n of ['coll', 'alice', 'mallory', 'oriane']) cast[n] = await createPerson(base, n);
  const owner = await signIn(base, cast.coll);
  const p = cast.coll.pod;
  cast.agent = await createAgent(base, cast.coll, owner);
  await put(owner, p + 'collective.ttl', `@prefix sc: <https://w3id.org/solid-collective/vocab#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#spike> a sc:Collective, foaf:Group; foaf:name "Spike"; sc:roster <collective/members.ttl>.`);
  await put(owner, p + 'collective.ttl.acl', acl(p + 'collective.ttl', false, [[cast.coll.webId, ['Read', 'Write', 'Control']], ['*', ['Read']]]));
  await put(owner, p + 'collective/members.ttl', rosterTtl([cast.alice.webId, cast.oriane.webId]));
  await put(owner, p + 'collective/members.ttl.acl', acl(p + 'collective/members.ttl', false, [[cast.coll.webId, ['Read', 'Write', 'Control']], [cast.agent.webId, ['Read']]]));
  // collective/snapshots/pad/: the owner creates the folder and its first .acl (docs/how-to/set-up-a-pad.md); from then on the agent keeps it in step with the roster.
  await put(owner, p + 'collective/snapshots/pad/.acl', acl(p + 'collective/snapshots/pad/', true, [[cast.coll.webId, ['Read', 'Write', 'Control']], [cast.agent.webId, ['Read', 'Write', 'Control']]]));
  // The members' half of the handshake (ADR 006): their own profile says org:memberOf the collective.
  for (const who of [cast.alice, cast.oriane]) await setMembership(base, who, p + 'collective.ttl#spike', true);
  cast.owner = owner;
  return cast;
};
