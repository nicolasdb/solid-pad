'use strict';
/**
 * Remembered accounts (pad slice 2, 2026-12-10). One self-contained browser script, served by the pad
 * at /ep_solid_oidc/accounts.js (index.js), loaded by the account chip on signed-in pages and by the
 * landings.
 *
 * Signed in: the chip (lib/account.js) carries data-webid and data-name; this script remembers that
 * WebID in localStorage "pad:identities" (this browser only, nothing leaves it).
 * Signed out: a page with <div id="pad-accounts"></div> (the landings) lists the WebIDs remembered
 * here, each a link that signs in as that WebID. The common case is switching between two WebIDs of
 * the same account at the same provider (Nicolas, 2026-12-10): the link always says prompt=consent,
 * or CSS silently reuses the WebID it remembers; the server derives login_hint from the WebID given as
 * issuer (lib/issuer.js loginHintFor), so the provider ticks the one clicked.
 *
 * Pure functions first (exported under `module` for the unit tests in node), the DOM part last.
 * Names are only ever set with textContent: a profile's name is text from a stranger's document.
 */
(function () {
  var KEY = 'pad:identities';
  var MAX = 5;
  var MAX_WEBID = 500;
  var MAX_NAME = 120;

  var isWebId = function (s) {
    if (typeof s !== 'string' || !s || s.length > MAX_WEBID) return false;
    try {
      var u = new URL(s);
      return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
    } catch (e) { return false; }
  };

  /** A stored value to a clean list: anything wrong is dropped; a corrupt value is an empty list. */
  var parse = function (raw) {
    var data;
    try { data = JSON.parse(raw); } catch (e) { return []; }
    if (!Array.isArray(data)) return [];
    var seen = {};
    var out = [];
    for (var i = 0; i < data.length && out.length < MAX; i++) {
      var e = data[i];
      if (e == null || typeof e !== 'object' || !isWebId(e.webId) || seen[e.webId]) continue;
      seen[e.webId] = true;
      out.push({
        webId: e.webId,
        name: typeof e.name === 'string' ? e.name.slice(0, MAX_NAME) : '',
        last: typeof e.last === 'number' && isFinite(e.last) ? e.last : 0,
      });
    }
    return out;
  };

  /** The list with this WebID first (most recent), no duplicate, at most MAX. */
  var record = function (list, webId, name, now) {
    if (!isWebId(webId)) return list;
    var entry = {webId: webId, name: typeof name === 'string' ? name.slice(0, MAX_NAME) : '', last: now};
    return [entry].concat(list.filter(function (e) { return e.webId !== webId; })).slice(0, MAX);
  };

  var forget = function (list, webId) {
    return list.filter(function (e) { return e.webId !== webId; });
  };

  /** Host and path, without https:// and /profile/card#me (same as lib/account.js shortWebId). */
  var shortWebId = function (webId) {
    try {
      var u = new URL(webId);
      var path = u.pathname.replace(/\/profile\/card$/, '').replace(/\/$/, '');
      return u.host + path + (u.hash && u.hash !== '#me' ? u.hash : '');
    } catch (e) { return String(webId); }
  };

  /** Always prompt=consent: CSS would otherwise reuse the WebID it remembers, not the one clicked. */
  var loginHref = function (webId) {
    return '/ep_solid_oidc/login?issuer=' + encodeURIComponent(webId) + '&prompt=consent';
  };

  var WORDS = {
    fr: {title: 'Déjà utilisés sur cet appareil', forget: 'Oublier'},
    en: {title: 'Used on this device before', forget: 'Forget'},
    nl: {title: 'Eerder gebruikt op dit toestel', forget: 'Vergeten'},
  };
  var wordsFor = function (lang) {
    var tag = String(lang || '').slice(0, 2).toLowerCase();
    return WORDS[tag] || WORDS.en;
  };

  var api = {KEY: KEY, MAX: MAX, parse: parse, record: record, forget: forget, shortWebId: shortWebId,
    loginHref: loginHref, wordsFor: wordsFor};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  // --- In the browser ---
  // localStorage can be missing or throw (storage disabled, some private modes): then nothing is
  // remembered and nothing is shown, the page works as before.
  var load = function () {
    try { return parse(window.localStorage.getItem(KEY)); } catch (e) { return []; }
  };
  var save = function (list) {
    try { window.localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* not remembered */ }
  };

  var render = function (box) {
    var list = load();
    while (box.firstChild) box.removeChild(box.firstChild);
    box.className = 'pad-accounts';
    box.hidden = list.length === 0;
    if (!list.length) return;
    var w = wordsFor(document.documentElement.lang);
    var title = document.createElement('p');
    title.className = 'pad-accounts-title';
    title.textContent = w.title;
    box.appendChild(title);
    var ul = document.createElement('ul');
    ul.className = 'pad-accounts-list';
    list.forEach(function (e) {
      var li = document.createElement('li');
      li.className = 'pad-accounts-item';
      var a = document.createElement('a');
      a.href = loginHref(e.webId);
      a.title = e.webId;
      var short = shortWebId(e.webId);
      if (e.name) {
        var n = document.createElement('span');
        n.className = 'pad-accounts-name';
        n.textContent = e.name;
        a.appendChild(n);
        a.appendChild(document.createTextNode(' '));
      }
      var id = document.createElement('span');
      id.className = 'pad-accounts-webid';
      id.textContent = short;
      a.appendChild(id);
      li.appendChild(a);
      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'pad-accounts-forget';
      x.setAttribute('aria-label', w.forget + ' ' + (e.name || short));
      x.title = w.forget;
      x.textContent = '×';
      x.addEventListener('click', function () {
        save(forget(load(), e.webId));
        render(box);
      });
      li.appendChild(x);
      ul.appendChild(li);
    });
    box.appendChild(ul);
  };

  var run = function () {
    var chip = document.querySelector('.solid-account[data-webid]');
    if (chip) save(record(load(), chip.getAttribute('data-webid'), chip.getAttribute('data-name') || '', Date.now()));
    var box = document.getElementById('pad-accounts');
    if (box) render(box);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
