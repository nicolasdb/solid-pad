'use strict';
/**
 * settings.json, rendered from the environment at every container start. Never edited by hand
 * (same idea as solid-css-overlay `start/describe.js`): a setting that matters for access is
 * either set here, from a variable that must be present, or it is Etherpad's own default.
 *
 * Fails with the NAME of what is missing, and never prints a secret.
 *
 * Settings and why (docs/reference/settings.md):
 *  - requireAuthentication + requireAuthorization: the roster gate (ep_solid_collective) only
 *    runs when both are true.
 *  - no anonymous pads, no IP logging, trustProxy behind Caddy.
 *  - `users` holds only the local admin; WebIDs are added to it at runtime by ep_solid_oidc, and
 *    "admin"/"guest" are prohibited as usernames there.
 *  - `/admin` and the HTTP API are blocked at the gateway, not here (Etherpad always authorizes
 *    static content and API endpoints; docs/explanation/threat-model.md).
 */
const fs = require('node:fs');

const REQUIRED = [
  // OIDC_CLIENT_ID/SECRET are optional since multi-issuer (2026-12-06): without them the pad is a
  // public client named by its Client ID Document at every provider, the default one included.
  'PUBLIC_URL', 'OIDC_ISSUER',
  'COLLECTIVE_URL', 'AGENT_CLIENT_ID', 'AGENT_CLIENT_SECRET', 'ADMIN_PASSWORD',
];

const renderSettings = (rawEnv) => {
  // COLLECTIVE_CONFIG_URL is the old name of COLLECTIVE_URL (solid-kit ADR 006 §10).
  const env = {...rawEnv, COLLECTIVE_URL: rawEnv.COLLECTIVE_URL || rawEnv.COLLECTIVE_CONFIG_URL};
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  const url = new URL(env.PUBLIC_URL);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('PUBLIC_URL must be https (only localhost may use http)');
  }
  if (env.ADMIN_PASSWORD.length < 16) throw new Error('ADMIN_PASSWORD must have at least 16 characters');
  // Sharing is OFF unless asked: collective/ already passes its rules (owner, members, agent) to
  // the snapshot folder, and the agent minted by the backoffice has Write there, not Control.
  const share = env.SHARE_WITH_MEMBERS === 'true';
  if (share && !(env.COLLECTIVE_OWNER_WEBIDS || '').trim()) {
    throw new Error('COLLECTIVE_OWNER_WEBIDS is required (the humans who keep Control of the snapshot folder) when SHARE_WITH_MEMBERS=true');
  }
  // The landing (a static page the gateway serves at this path, deploy/openfab/pad-openfab.caddy):
  // where a signed-out visitor is sent instead of the default provider. A path on the pad's origin.
  if (env.LANDING_PATH && !/^\/(?![\/\\])/.test(env.LANDING_PATH)) {
    throw new Error('LANDING_PATH must be a path on the pad (starting with one "/"), e.g. /signin');
  }
  const num = (k, d) => (env[k] ? Number(env[k]) : d);
  return {
    title: env.PAD_TITLE || 'Pad',
    publicURL: env.PUBLIC_URL,
    ip: '0.0.0.0',
    port: 9001,
    trustProxy: env.TRUST_PROXY !== 'false',
    skinName: env.SKIN_NAME || 'colibris',
    requireAuthentication: true,
    requireAuthorization: true,
    editOnly: false,
    disableIPlogging: true,
    showSettingsInAdminPage: false,
    // Etherpad 3.3 (found on the first deployment, OpenFab 2026-12-05):
    // - its update check is `updates.tier` (`updateCheck` is gone: "Unknown Setting"); the pad's
    //   page asked /api/version-status, which the gateway blocks, so every page logged a 404;
    updates: {tier: 'off'},
    // - a member who creates a pad got a "save your deletion token" pop-up: members do not delete
    //   pads with tokens, the collective decides what to keep (and pop-ups are out, UX rules);
    suppressPadDeletionTokenModal: true,
    // - dark mode followed the device and swapped Etherpad's own colours over the skin's slots
    //   (a dark editor on a light skin). Light by default (kit ADR 008) until pad.js switches
    //   the skin's themes itself.
    enableDarkMode: false,
    // /stats is blocked at the gateway; nothing reads it.
    enableMetrics: false,
    dbType: env.DB_TYPE || 'sqlite',
    dbSettings: JSON.parse(env.DB_SETTINGS || '{"filename": "/opt/etherpad-lite/var/etherpad.db"}'),
    users: {admin: {password: env.ADMIN_PASSWORD, is_admin: true}},
    ep_solid_oidc: {
      // The default provider (a sign-in that names none). Any Solid provider is accepted; the
      // WebID's profile must name the one that signed (ep_solid_oidc/lib/issuer.js).
      issuer: env.OIDC_ISSUER,
      ...(env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET
        ? {client_id: env.OIDC_CLIENT_ID, client_secret: env.OIDC_CLIENT_SECRET} : {}),
      client_name: env.PAD_TITLE || 'Pad',
      base_url: env.PUBLIC_URL,
      scope: ['openid', 'webid'],
      ...(env.LANDING_PATH ? {landing_path: env.LANDING_PATH} : {}),
    },
    ep_solid_snapshot: {
      config_url: env.COLLECTIVE_URL,
      public_url: env.PUBLIC_URL,
      ...(env.COLLECTIVE_WEBID ? {collective_webid: env.COLLECTIVE_WEBID} : {}),
      pads_path: env.PADS_PATH || 'collective/snapshots/pad/',
      idle_seconds: num('SNAPSHOT_IDLE_SECONDS', 300),
      max_wait_seconds: num('SNAPSHOT_MAX_WAIT_SECONDS', 1800),
      include_saved_by: env.SNAPSHOT_SAVED_BY === 'true',
      // Opt-in: the folder's .acl follows the roster (Read for each member, Control for these humans and the agent).
      share_with_members: share,
      acl_owners: (env.COLLECTIVE_OWNER_WEBIDS || '').split(',').map((x) => x.trim()).filter(Boolean),
      acl_sync_seconds: num('ACL_SYNC_SECONDS', 60),
      ...(env.COLLECTIVE_IRI ? {collective_iri: env.COLLECTIVE_IRI} : {}),
      agent: {
        client_id: env.AGENT_CLIENT_ID,
        client_secret: env.AGENT_CLIENT_SECRET,
        oidc_issuer: env.AGENT_OIDC_ISSUER || env.OIDC_ISSUER,
      },
    },
    ep_solid_collective: {
      config_url: env.COLLECTIVE_URL,
      ...(env.COLLECTIVE_IRI ? {collective_iri: env.COLLECTIVE_IRI} : {}),
      agent: {
        client_id: env.AGENT_CLIENT_ID,
        client_secret: env.AGENT_CLIENT_SECRET,
        oidc_issuer: env.AGENT_OIDC_ISSUER || env.OIDC_ISSUER,
      },
      ttl_seconds: num('ROSTER_TTL_SECONDS', 60),
      stale_seconds: num('ROSTER_STALE_SECONDS', 600),
      // The handshake (profile says org:memberOf) is on; ROSTER_ONLY=true turns it off.
      require_handshake: env.ROSTER_ONLY !== 'true',
    },
  };
};

if (require.main === module) {
  const out = process.argv[2] || '/opt/etherpad-lite/settings.json';
  try {
    fs.writeFileSync(out, JSON.stringify(renderSettings(process.env), null, 2), {mode: 0o600});
  } catch (err) {
    console.error(`solid-pad: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {renderSettings, REQUIRED};
