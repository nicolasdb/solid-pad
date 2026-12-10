'use strict';
/**
 * Who is signed in, and a way out, inside the pad (Nicolas, 2026-12-06: "on ne voit nulle part avec
 * quel compte je suis logué, ni aucune commande de logout"). After a wrong account was picked at the
 * provider (the organisation's WebID instead of the person's own), nothing in Etherpad said so.
 *
 * Rendered server-side into Etherpad's templates (eejsBlock_* hooks): the WebID comes from the
 * session, never from the page, and is escaped. Words go through Etherpad's own i18n (locales/).
 */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);

/** A WebID made short enough for a toolbar: host and path, without https:// and /profile/card#me. */
const shortWebId = (webId) => {
  try {
    const u = new URL(webId);
    const path = u.pathname.replace(/\/profile\/card$/, '').replace(/\/$/, '');
    return `${u.host}${path}${u.hash && u.hash !== '#me' ? u.hash : ''}`;
  } catch (e) {
    return String(webId);
  }
};

/**
 * The chip: the short WebID (full one on hover and for screen readers) and "Sign out".
 * data-webid and data-name, and the script, are for remembered accounts (lib/accounts.js, slice 2,
 * 2026-12-10): the script stores this WebID in the browser so the landing can offer it next time.
 */
const accountHtml = ({webId, name = '', logoutUrl, scriptUrl, tag = 'li', place = 'pad'}) => `<${tag} class="solid-account solid-account--${place}" \
data-webid="${esc(webId)}" data-name="${esc(String(name || '').slice(0, 120))}">\
<span class="solid-account-label" data-l10n-id="ep_solid_oidc.signedInAs">Signed in as</span> \
<span class="solid-account-id" title="${esc(webId)}">${esc(shortWebId(webId))}</span> \
<a class="solid-account-out" href="${esc(logoutUrl)}" data-l10n-id="ep_solid_oidc.signOut">Sign out</a>\
${scriptUrl ? `<script src="${esc(scriptUrl)}" defer></script>` : ''}</${tag}>`;

// Colibris's own variables where they exist (the skin maps its slots onto them), plain otherwise.
const ACCOUNT_CSS = `<style>
.solid-account { display: flex; align-items: center; gap: .5rem; padding: 0 .5rem; font-size: .85rem; white-space: nowrap; color: var(--text-color, inherit); }
.solid-account-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.solid-account-id { max-width: 14rem; overflow: hidden; text-overflow: ellipsis; opacity: .8; }
.solid-account-out { color: inherit; text-decoration: underline; }
/* Home page: left of Etherpad's settings gear (top right), not on it (2026-12-06). */
.solid-account--home { position: absolute; top: 1.6rem; right: 4.5rem; z-index: 1; }
@media (max-width: 800px) { .solid-account-id { max-width: 8rem; } }
</style>`;

module.exports = {shortWebId, accountHtml, ACCOUNT_CSS};
