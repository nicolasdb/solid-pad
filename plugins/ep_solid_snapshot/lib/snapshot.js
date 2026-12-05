'use strict';
/**
 * The write: pad → Markdown → one PUT, by the collective's agent, to one target.
 *
 *  - A second run with no change writes nothing: `lastSavedRev` (kept per pad) is compared with
 *    the head revision, and is only advanced after the PUT succeeded.
 *  - Single writer, so a plain PUT is enough (no If-Match); CSS creates `pads/` on the first PUT.
 *  - Nothing here knows how to build a URL: `target.urlFor` does, and refuses what is not inside.
 */
const {slugOf} = require('./slug');
const {htmlToMarkdown, header} = require('./markdown');

const createSnapshotter = ({fetch, target, store, readPad, sourceUrlFor, now = () => new Date(), includeSavedBy = false, logger = console}) => {
  const lastKey = (padId) => `ep_solid_snapshot:${padId}:lastSavedRev`;

  /**
   * @param {string} padId
   * @param {'button'|'timer'} trigger
   * @param {string} [webId] who pressed the button; written to the header only when `includeSavedBy`
   * @returns {Promise<{written: boolean, url?: string, revision: number}>}
   */
  const save = async (padId, trigger, webId) => {
    const {html, revision} = await readPad(padId);
    const last = await store.get(lastKey(padId));
    if (last === revision) return {written: false, revision};

    const url = target.urlFor(slugOf(padId));
    const body = header({
      source: sourceUrlFor(padId), revision, saved: now().toISOString(),
      savedBy: includeSavedBy ? (trigger === 'button' && webId ? webId : 'timer') : undefined,
    }) + '\n' + htmlToMarkdown(html);

    const res = await fetch(url, {method: 'PUT', headers: {'Content-Type': 'text/markdown'}, body});
    if (!res.ok) throw new Error(`PUT ${url} answered ${res.status}`);
    await store.set(lastKey(padId), revision);
    logger.info(`ep_solid_snapshot: ${padId} revision ${revision} saved (${trigger})`);
    return {written: true, url, revision};
  };

  return {save};
};

module.exports = {createSnapshotter};
