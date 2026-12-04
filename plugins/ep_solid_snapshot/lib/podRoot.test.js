import {describe, it, expect} from 'vitest';
import {findPodRoot, declaresStorage} from './podRoot';

const profile = (extra) => `@prefix pim: <http://www.w3.org/ns/pim/space#>. <#me> a <http://xmlns.com/foaf/0.1/Person>${extra}.`;
const answer = (routes) => async (url, init = {}) => {
  const r = routes[`${init.method || 'GET'} ${url}`];
  if (!r) return new Response('', {status: 404});
  return new Response(r.body ?? '', {status: r.status ?? 200, headers: r.headers ?? {}});
};

describe('findPodRoot', () => {
  it('reads pim:storage from the profile, wherever the WebID lives', async () => {
    const f = answer({'GET https://id.example/me': {body: profile('; pim:storage <https://pods.example/coll/>')}});
    expect(await findPodRoot({webId: 'https://id.example/me#me', fetch: f})).toBe('https://pods.example/coll/');
  });
  it('refuses to guess between several storages, then walks up', async () => {
    const f = answer({
      'GET https://pod.example/coll/profile/card': {body: profile('; pim:storage <https://a.example/>, <https://b.example/>')},
      'HEAD https://pod.example/coll/profile/': {headers: {}},
      'HEAD https://pod.example/coll/': {headers: {link: '<http://www.w3.org/ns/pim/space#Storage>; rel="type"'}},
    });
    expect(await findPodRoot({webId: 'https://pod.example/coll/profile/card#me', url: 'https://pod.example/coll/profile/card', fetch: f})).toBe('https://pod.example/coll/');
  });
  it('walking up stops at the FIRST storage, not the server root', async () => {
    const storage = {link: '<http://www.w3.org/ns/pim/space#Storage>; rel="type"'};
    const f = answer({
      'GET https://pod.example/coll/profile/card': {status: 404},
      'HEAD https://pod.example/coll/profile/': {headers: {}},
      'HEAD https://pod.example/coll/': {headers: storage},
      'HEAD https://pod.example/': {headers: storage},
    });
    expect(await findPodRoot({webId: 'https://pod.example/coll/profile/card#me', url: 'https://pod.example/coll/profile/card', fetch: f})).toBe('https://pod.example/coll/');
  });
  it('a container that will not say ends the walk with null', async () => {
    const f = answer({'GET https://pod.example/coll/profile/card': {status: 404}, 'HEAD https://pod.example/coll/profile/': {status: 401}});
    expect(await findPodRoot({webId: 'https://pod.example/coll/profile/card#me', url: 'https://pod.example/coll/profile/card', fetch: f})).toBeNull();
  });
  it('walks up from the config.ttl when the profile says nothing and its own folder will not answer', async () => {
    const f = answer({
      'GET https://pod.example/coll/profile/card': {body: profile('')},
      'HEAD https://pod.example/coll/': {headers: {link: '<http://www.w3.org/ns/pim/space#Storage>; rel="type"'}},
    });
    expect(await findPodRoot({webId: 'https://pod.example/coll/profile/card#me', url: 'https://pod.example/coll/config.ttl', fetch: f})).toBe('https://pod.example/coll/');
  });
  it('reads a Link header with several relations', () => {
    expect(declaresStorage('<http://www.w3.org/ns/ldp#Resource>; rel="type", <http://www.w3.org/ns/pim/space#Storage>; rel="type"')).toBe(true);
    expect(declaresStorage('<http://www.w3.org/ns/pim/space#Storage>; rel="describedby"')).toBe(false);
  });
});
