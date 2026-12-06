import {describe, it, expect} from 'vitest';
import {createRequire} from 'node:module';
const {refusalPage, pickLang} = createRequire(import.meta.url)('./refusal.js');

const base = {webId: 'https://id.example/profile/card#me', status: 'not-listed', name: 'OpenFab', issuer: 'https://pod.example/',
  loginUrl: '/ep_solid_oidc/login', logoutUrl: '/ep_solid_oidc/logout'};

describe('refusalPage', () => {
  it('shows the refused WebID and the reason, and a way to sign in as someone else', () => {
    const html = refusalPage(base);
    expect(html).toContain('https://id.example/profile/card#me');
    expect(html).toContain('pas dans la liste des membres de OpenFab');
    expect(html).toContain('name="prompt" value="consent"');
    expect(html).toContain('name="issuer" value="https://pod.example/"');
    expect(html).toContain('action="/ep_solid_oidc/login"');
    expect(html).toContain('href="/ep_solid_oidc/logout"');
  });
  it('names each reason differently', () => {
    expect(refusalPage({...base, status: 'no-handshake'})).toContain('org:memberOf');
    expect(refusalPage({...base, status: 'unknown'})).toContain('ne peut pas être lue');
  });
  it('escapes everything it did not write (the WebID and the name come from outside)', () => {
    const html = refusalPage({...base, webId: 'https://x.example/"><script>alert(1)</script>', name: '<b>X</b>', issuer: '"><x'});
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>X</b>');
    expect(html).not.toContain('"><x');
  });
  it('speaks fr, en or nl from Accept-Language, French otherwise', () => {
    expect(pickLang('en-GB,en;q=0.9')).toBe('en');
    expect(pickLang('de-DE, nl;q=0.8')).toBe('nl');
    expect(pickLang('')).toBe('fr');
    expect(refusalPage({...base, lang: 'en'})).toContain('Switch account');
  });
});
