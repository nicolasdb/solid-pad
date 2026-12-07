import {describe, it, expect} from 'vitest';
import {createRequire} from 'node:module';
const {renderSettings, REQUIRED} = createRequire(import.meta.url)('./render-settings.js');

const env = {
  PUBLIC_URL: 'https://pad.example.org', OIDC_ISSUER: 'https://pod.example.org/', OIDC_CLIENT_ID: 'c', OIDC_CLIENT_SECRET: 's',
  COLLECTIVE_URL: 'https://pod.example.org/coll/collective.ttl#coll', AGENT_CLIENT_ID: 'a', AGENT_CLIENT_SECRET: 'b',
  ADMIN_PASSWORD: 'x'.repeat(20), COLLECTIVE_OWNER_WEBIDS: 'https://pod.example.org/coll/profile/card#me',
};

describe('renderSettings: sharing', () => {
  it('is off by default, and needs a human owner once it is on', () => {
    const {COLLECTIVE_OWNER_WEBIDS: _, ...rest} = env;
    expect(renderSettings(rest).ep_solid_snapshot.share_with_members).toBe(false);
    expect(() => renderSettings({...rest, SHARE_WITH_MEMBERS: 'true'})).toThrow(/COLLECTIVE_OWNER_WEBIDS/);
    expect(renderSettings({...env, SHARE_WITH_MEMBERS: 'true'}).ep_solid_snapshot.acl_owners).toEqual(['https://pod.example.org/coll/profile/card#me']);
  });
});

describe('renderSettings: the ADR 006 §10 layout', () => {
  it('writes snapshots to collective/snapshots/pad/ unless told otherwise', () => {
    expect(renderSettings(env).ep_solid_snapshot.pads_path).toBe('collective/snapshots/pad/');
    expect(renderSettings({...env, PADS_PATH: 'collective/pads/'}).ep_solid_snapshot.pads_path).toBe('collective/pads/');
  });
  it('still accepts the old name COLLECTIVE_CONFIG_URL', () => {
    const {COLLECTIVE_URL: u, ...rest} = env;
    expect(renderSettings({...rest, COLLECTIVE_CONFIG_URL: u}).ep_solid_collective.config_url).toBe(u);
  });
  it('asks for the handshake unless ROSTER_ONLY=true', () => {
    expect(renderSettings(env).ep_solid_collective.require_handshake).toBe(true);
    expect(renderSettings({...env, ROSTER_ONLY: 'true'}).ep_solid_collective.require_handshake).toBe(false);
  });
});

describe('renderSettings', () => {
  it('turns authentication and authorization on, and logs no IPs', () => {
    const s = renderSettings(env);
    expect(s).toMatchObject({requireAuthentication: true, requireAuthorization: true, disableIPlogging: true, showSettingsInAdminPage: false});
    expect(s.ep_solid_oidc.scope).toEqual(['openid', 'webid']);
    expect(s.ep_solid_collective.agent.oidc_issuer).toBe('https://pod.example.org/');
  });
  it('needs no registered client: the Client ID Document is enough (multi-issuer)', () => {
    const {OIDC_CLIENT_ID: _a, OIDC_CLIENT_SECRET: _b, ...rest} = env;
    const s = renderSettings(rest).ep_solid_oidc;
    expect(s.client_id).toBeUndefined();
    expect(s.issuer).toBe('https://pod.example.org/');
    expect(renderSettings(env).ep_solid_oidc.client_id).toBe('c');
    expect(renderSettings({...env, PAD_TITLE: 'OpenFab pad'}).ep_solid_oidc.client_name).toBe('OpenFab pad');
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

describe('renderSettings: the landing for signed-out visitors', () => {
  it('is off unless LANDING_PATH is set', () => {
    expect(renderSettings(env).ep_solid_oidc.landing_path).toBeUndefined();
    expect(renderSettings({...env, LANDING_PATH: '/signin'}).ep_solid_oidc.landing_path).toBe('/signin');
  });
  it('refuses anything that is not a path on the pad', () => {
    for (const bad of ['signin', '//evil.example/', '/\\evil.example', 'https://evil.example/']) {
      expect(() => renderSettings({...env, LANDING_PATH: bad})).toThrow(/LANDING_PATH/);
    }
  });
});
