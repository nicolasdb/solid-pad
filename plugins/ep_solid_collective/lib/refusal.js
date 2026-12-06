'use strict';
/**
 * The page a signed-in person sees when the gate refuses them, instead of Etherpad's bare
 * "Forbidden" (first sign-in at OpenFab, 2026-12-06: the person had signed in, without noticing,
 * as their organisation's WebID; the provider remembered that choice, so every retry came back to
 * the same "Forbidden", with no account shown and no way out).
 *
 * It says which WebID was refused and why, and offers one way out: sign in again, at the same
 * provider or another one, with prompt=consent so the provider asks which WebID to use instead of
 * reusing the remembered one. Only our own words and the WebID/issuer (escaped) are shown.
 */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);

const TEXT = {
  fr: {
    title: 'Accès refusé', signedAs: 'Tu es connecté·e avec le WebID',
    'not-listed': (n) => `Ce WebID n'est pas dans la liste des membres${n ? ` de ${n}` : ' du collectif'}.`,
    'no-handshake': (n) => `Ce WebID est dans la liste${n ? ` de ${n}` : ''}, mais son profil ne dit pas (ou pas lisiblement) qu'il en est membre : la ligne org:memberOf manque.`,
    unknown: () => 'La liste des membres ne peut pas être lue pour l\'instant : personne ne peut entrer. Réessaie dans un moment.',
    hint: 'Pas le bon compte ? Reconnecte-toi : ton fournisseur te demandera quel WebID utiliser.',
    label: 'Fournisseur ou WebID', button: 'Changer de compte', logout: 'Se déconnecter',
  },
  en: {
    title: 'Access refused', signedAs: 'You are signed in with the WebID',
    'not-listed': (n) => `This WebID is not on the member list${n ? ` of ${n}` : ' of the collective'}.`,
    'no-handshake': (n) => `This WebID is on the list${n ? ` of ${n}` : ''}, but its profile does not say (or not readably) that it is a member: the org:memberOf line is missing.`,
    unknown: () => 'The member list cannot be read right now, so nobody can enter. Try again in a moment.',
    hint: 'Not the right account? Sign in again: your provider will ask which WebID to use.',
    label: 'Provider or WebID', button: 'Switch account', logout: 'Sign out',
  },
  nl: {
    title: 'Toegang geweigerd', signedAs: 'Je bent aangemeld met de WebID',
    'not-listed': (n) => `Deze WebID staat niet op de ledenlijst${n ? ` van ${n}` : ' van het collectief'}.`,
    'no-handshake': (n) => `Deze WebID staat op de lijst${n ? ` van ${n}` : ''}, maar het profiel zegt niet (of niet leesbaar) dat het lid is: de regel org:memberOf ontbreekt.`,
    unknown: () => 'De ledenlijst kan nu niet gelezen worden, dus niemand kan binnen. Probeer zo meteen opnieuw.',
    hint: 'Niet het juiste account? Meld je opnieuw aan: je provider vraagt welke WebID je wilt gebruiken.',
    label: 'Provider of WebID', button: 'Ander account', logout: 'Afmelden',
  },
};

/** The first of fr/en/nl in Accept-Language, else fr (the collectives using it so far are French-speaking). */
const pickLang = (header) => {
  for (const part of String(header || '').split(',')) {
    const tag = part.trim().slice(0, 2).toLowerCase();
    if (TEXT[tag]) return tag;
  }
  return 'fr';
};

const refusalPage = ({webId, status, name, issuer, lang = 'fr', loginUrl, logoutUrl}) => {
  const t = TEXT[lang] || TEXT.fr;
  const reason = (t[status] || t['not-listed'])(name ? esc(name) : '');
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t.title}</title>
<body style="font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;line-height:1.5">
<h1 style="font-size:1.3rem">${t.title}</h1>
<p>${t.signedAs}<br><code style="word-break:break-all">${esc(webId)}</code></p>
<p>${reason}</p>
<p>${t.hint}</p>
<form method="get" action="${esc(loginUrl)}" style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:end">
<input type="hidden" name="prompt" value="consent">
<label style="flex:1 1 16rem">${t.label}<br><input name="issuer" value="${esc(issuer || '')}" required inputmode="url" autocomplete="url" spellcheck="false" style="width:100%;font:inherit;padding:.4rem"></label>
<button type="submit" style="font:inherit;padding:.4rem .8rem">${t.button}</button>
</form>
<p><a href="${esc(logoutUrl)}">${t.logout}</a></p>
</body></html>`;
};

module.exports = {refusalPage, pickLang, TEXT};
