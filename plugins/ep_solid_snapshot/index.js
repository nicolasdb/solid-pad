'use strict';
/**
 * Etherpad hooks: snapshots to the collective's pod.
 *
 * Triggers: the toolbar button (POST /ep_solid_snapshot/save/:padId, only for a signed-in member:
 * Etherpad's session check and ep_solid_collective's `authorize` both run before this route),
 * and a timer fed by `padUpdate` (lib/scheduler.js). On shutdown, pending pads are saved.
 *
 * Fails closed: if the pod root or the agent cannot be established, nothing is written and the
 * button answers 503; the pad itself keeps working.
 */
const {createAgent} = require('./lib/agent');
const {findPodRoot} = require('./lib/podRoot');
const {createTarget} = require('./lib/target');
const {createSnapshotter} = require('./lib/snapshot');
const {createScheduler} = require('./lib/scheduler');
const {createRoster} = require('./lib/roster');
const {createAclSync} = require('./lib/acl');

let settings = null;
let logger = console;
let snapshotter = null; // set once the pod root is known
let scheduler = null;
let aclTimer = null;
let setup = null; // promise of the lazy set-up
const lastButton = new Map(); // padId -> ms, so a held button is not a flood of PUTs

// Etherpad's own modules are only there at runtime, inside Etherpad.
const etherpad = () => ({
  padManager: require('ep_etherpad-lite/node/db/PadManager'),
  exportHtml: require('ep_etherpad-lite/node/utils/ExportHtml'),
  db: require('ep_etherpad-lite/node/db/DB').db,
});

const configure = async (s) => {
  const agent = createAgent({clientId: s.agent.client_id, clientSecret: s.agent.client_secret, oidcIssuer: s.agent.oidc_issuer});
  // The pod root is asked of the server, never read off a URL (lib/podRoot.js says how and why).
  const podRoot = await findPodRoot({webId: s.collective_webid, url: s.config_url, fetch: agent.fetch});
  if (!podRoot) throw new Error(`could not find the collective's pod root (profile ${s.collective_webid || '-'}, config ${s.config_url})`);
  const target = createTarget({podRoot, padsPath: s.pads_path || 'collective/snapshots/pad/'});
  const ep = etherpad();
  snapshotter = createSnapshotter({
    fetch: agent.fetch,
    target,
    store: {get: (k) => ep.db.get(k), set: (k, v) => ep.db.set(k, v)},
    readPad: async (padId) => {
      const pad = await ep.padManager.getPad(padId);
      const revision = pad.getHeadRevisionNumber();
      return {revision, html: await ep.exportHtml.getPadHTML(pad, revision)};
    },
    sourceUrlFor: (padId) => new URL(`p/${encodeURIComponent(padId)}`, s.public_url.endsWith('/') ? s.public_url : s.public_url + '/').href,
    includeSavedBy: !!s.include_saved_by,
    logger,
  });
  scheduler = createScheduler({
    idleMs: (s.idle_seconds ?? 300) * 1000,
    maxWaitMs: (s.max_wait_seconds ?? 1800) * 1000,
    save: (padId, trigger) => snapshotter.save(padId, trigger),
    logger,
  });
  logger.info(`ep_solid_snapshot: writing to ${target.container}`);

  // Sharing: the snapshot folder's .acl follows the roster (lib/acl.js). One failed run is logged and tried again.
  if (s.share_with_members === true) {
    const roster = createRoster({
      fetch: agent.fetch, configUrl: s.config_url, collectiveIri: s.collective_iri,
      ttlMs: (s.roster_ttl_seconds ?? 60) * 1000, staleMs: (s.roster_stale_seconds ?? 600) * 1000, logger,
    });
    const sync = createAclSync({fetch: agent.fetch, target, agentWebId: await agent.webId(), owners: s.acl_owners || [], roster, logger});
    const tick = () => sync.run().catch((err) => logger.error(`ep_solid_snapshot: sharing: ${err.message}`));
    tick();
    aclTimer = setInterval(tick, (s.acl_sync_seconds ?? 60) * 1000);
    if (aclTimer.unref) aclTimer.unref();
  }
};

const ready = () => {
  if (!settings) return Promise.reject(new Error('not configured'));
  setup ??= configure(settings).catch((err) => { setup = null; throw err; });
  return setup;
};

exports.loadSettings = async (hookName, {settings: all}) => {
  const s = all.ep_solid_snapshot;
  if (!s || !s.agent || !s.config_url || !s.public_url) {
    logger.warn('ep_solid_snapshot: not configured (agent, config_url, public_url); snapshots are off');
    settings = null;
    return;
  }
  settings = s;
};

exports.padUpdate = async (hookName, {pad}) => {
  if (!settings) return;
  try { await ready(); scheduler.touch(pad.id); } catch (err) { logger.error(`ep_solid_snapshot: ${err.message}`); }
};

exports.shutdown = async () => { clearInterval(aclTimer); if (scheduler) await scheduler.flush(); };

exports.expressCreateServer = (hookName, {app}) => {
  app.post('/ep_solid_snapshot/save/:padId', async (req, res) => {
    try {
      // Not CORS-able without a preflight, which Etherpad does not answer: a page on another site
      // cannot send this header with the member's cookie.
      const origin = req.get('origin');
      if (req.get('x-requested-with') !== 'solid-pad' || (origin && settings && new URL(origin).origin !== new URL(settings.public_url).origin)) {
        return res.status(403).json({error: 'forbidden'});
      }
      const webId = req.session && req.session.user && req.session.user.username;
      if (!webId) return res.status(401).json({error: 'sign in'});
      const {padId} = req.params;
      const ep = etherpad();
      if (!(await ep.padManager.doesPadExist(padId))) return res.status(404).json({error: 'no such pad'});
      const last = lastButton.get(padId) || 0;
      if (Date.now() - last < 5000) return res.status(429).json({error: 'wait a few seconds'});
      lastButton.set(padId, Date.now());
      try { await ready(); } catch (err) { logger.error(`ep_solid_snapshot: ${err.message}`); return res.status(503).json({error: 'snapshots are not available'}); }
      const result = await snapshotter.save(padId, 'button', webId);
      return res.json(result);
    } catch (err) {
      logger.error(`ep_solid_snapshot: button save failed: ${err.message}`);
      return res.status(502).json({error: 'the pod did not accept the save'});
    }
  });
};

// Etherpad's icon font has no "save" glyph, so the button carries its own (a tray with an arrow).
// currentColor: it takes the toolbar's colour from whatever skin is mounted.
const ICON = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v8M5 7l3 3 3-3M2.5 11.5v2h11v-2"/></svg>';

exports.eejsBlock_editbarMenuRight = (hookName, context) => {
  const label = "Save to the collective's pod";
  context.content = `<li data-key="solidPadSave" data-type="button" class="solid-pad-save"><a class="grouped-left" title="${label}"><button class="buttonicon" type="button" aria-label="${label}" style="display:inline-flex;align-items:center;justify-content:center">${ICON}</button></a></li>${context.content}`;
};

exports._test = {setSnapshotter: (s) => { snapshotter = s; }};
