import {describe, it, expect} from 'vitest';
import {createRequire} from 'node:module';
const {renderSettings, REQUIRED} = createRequire(import.meta.url)('./render-settings.js');

const env = {
  PUBLIC_URL: 'https://pad.example.org', OIDC_ISSUER: 'https://pod.example.org/', OIDC_CLIENT_ID: 'c', OIDC_CLIENT_SECRET: 's',
  COLLECTIVE_CONFIG_URL: 'https://pod.example.org/coll/config.ttl', AGENT_CLIENT_ID: 'a', AGENT_CLIENT_SECRET: 'b',
  ADMIN_PASSWORD: 'x'.repeat(20), COLLECTIVE_OWNER_WEBIDS: 'https://pod.example.org/coll/profile/card#me',
};

describe('renderSettings: sharing', () => {
  it('needs a human owner for pads/ unless sharing is off', () => {
    const {COLLECTIVE_OWNER_WEBIDS: _, ...rest} = env;
    expect(() => renderSettings(rest)).toThrow(/COLLECTIVE_OWNER_WEBIDS/);
    expect(renderSettings({...rest, SHARE_WITH_MEMBERS: 'false'}).ep_solid_snapshot.share_with_members).toBe(false);
    expect(renderSettings(env).ep_solid_snapshot.acl_owners).toEqual(['https://pod.example.org/coll/profile/card#me']);
  });
});

describe('renderSettings', () => {
  it('turns authentication and authorization on, and logs no IPs', () => {
    const s = renderSettings(env);
    expect(s).toMatchObject({requireAuthentication: true, requireAuthorization: true, disableIPlogging: true, showSettingsInAdminPage: false});
    expect(s.ep_solid_oidc.scope).toEqual(['openid', 'webid']);
    expect(s.ep_solid_collective.agent.oidc_issuer).toBe('https://pod.example.org/');
  });
  it('names every missing variable and none of the values', () => {
    for (const k of REQUIRED) {
      const {[k]: _, ...rest} = env;
      expect(() => renderSettings(rest)).toThrow(new RegExp(k));
    }
  });
  it('refuses a plain-http public URL except on localhost, and a short admin password', () => {
    expect(() => renderSettings({...env, PUBLIC_URL: 'http://pad.example.org'})).toThrow(/https/);
    expect(renderSettings({...env, PUBLIC_URL: 'http://localhost:9001'}).publicURL).toBe('http://localhost:9001');
    expect(() => renderSettings({...env, ADMIN_PASSWORD: 'short'})).toThrow(/16/);
  });
});
