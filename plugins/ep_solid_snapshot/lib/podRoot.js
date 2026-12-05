'use strict';
/**
 * The collective's pod root, asked of the server and never read off a URL's shape
 * (solid-kit CLAUDE.md "Pod-root discovery"; same rule as solid-css-overlay mcp-connector
 * `src/podRoot.js`, kept as short as the pad needs):
 *  1. the WebID profile's `pim:storage`;
 *  2. otherwise walk up the containers and STOP AT THE FIRST that answers with
 *     `Link: <pim:Storage>; rel="type"` (a multi-pod server advertises it on its own root too:
 *     going past the first hit yields the server root, which is not the pod and not writable);
 *  3. a container that answers without saying (401, 403, error) ENDS the walk with null.
 */
const {Parser} = require('n3');

const PIM_STORAGE = 'http://www.w3.org/ns/pim/space#Storage';
const PIM_STORAGE_PRED = 'http://www.w3.org/ns/pim/space#storage';

const declaresStorage = (link) => !!link && link.split(/,(?=\s*<)/).some((part) => {
  const m = /^\s*<([^>]*)>(.*)$/s.exec(part);
  return m && m[1] === PIM_STORAGE && /;\s*rel\s*=\s*"?([^";]*)"?/i.exec(m[2])?.[1].split(/\s+/).includes('type');
});

const fromProfile = async (webId, fetch) => {
  const doc = webId.split('#')[0];
  const res = await fetch(doc, {headers: {Accept: 'text/turtle'}});
  if (!res.ok) return null;
  const quads = new Parser({baseIRI: doc}).parse(await res.text());
  const roots = quads.filter((q) => q.subject.value === webId && q.predicate.value === PIM_STORAGE_PRED).map((q) => q.object.value);
  return roots.length === 1 ? roots[0] : null; // several storages: which one is meant cannot be guessed
};

const walkUp = async (url, fetch) => {
  let u = new URL(url);
  u.hash = ''; u.search = '';
  let container = u.pathname.endsWith('/') ? u : new URL('./', u);
  for (;;) {
    const res = await fetch(container.href, {method: 'HEAD'});
    if (declaresStorage(res.headers.get('link'))) return container.href;
    if (!res.ok || container.pathname === '/') return null;
    container = new URL('../', container);
  }
};

/**
 * The pod root of a collective, from whichever of these it is given, in this order:
 *  - `webId`: the collective's WebID profile, when it says `pim:storage`;
 *  - `url`: a document the collective owns inside its pod (its config.ttl), walked up from.
 *
 * WHY BOTH (found building the cast): CSS 7 writes NO `pim:storage` into a new pod's profile, and
 * walking up from the profile ends at once, because `profile/` answers 401 to everyone but the
 * owner. The collective's config.ttl is public and sits at the pod root (or one folder below), so
 * walking up from it finds the storage. `pim:storage` is still preferred where a profile has it.
 *
 * @returns {Promise<string|null>}
 */
const findPodRoot = async ({webId, url, fetch}) => {
  if (webId) {
    const declared = await fromProfile(webId, fetch);
    if (declared) return declared;
  }
  return url ? walkUp(url, fetch) : null;
};

module.exports = {findPodRoot, declaresStorage};
