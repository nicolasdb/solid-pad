import {describe, it, expect} from 'vitest';
import {createRequire} from 'node:module';
const {shortWebId, accountHtml} = createRequire(import.meta.url)('./account.js');

describe('shortWebId', () => {
  it('drops https://, /profile/card and #me', () => {
    expect(shortWebId('https://id.syntonie.be/profile/card#me')).toBe('id.syntonie.be');
    expect(shortWebId('https://pod.nicolasdb.eu/nicolas/profile/card#me')).toBe('pod.nicolasdb.eu/nicolas');
  });
  it('keeps a fragment other than #me, and anything that is not a URL as it is', () => {
    expect(shortWebId('https://x.example/people#alice')).toBe('x.example/people#alice');
    expect(shortWebId('not a url')).toBe('not a url');
  });
});

describe('accountHtml', () => {
  it('shows the short WebID, the full one as a title, and a sign-out link', () => {
    const h = accountHtml({webId: 'https://pod.example/a/profile/card#me', logoutUrl: 'https://pad.example/ep_solid_oidc/logout'});
    expect(h).toMatch(/^<li class="solid-account solid-account--pad" data-webid="/);
    expect(h).toContain('title="https://pod.example/a/profile/card#me">pod.example/a<');
    expect(h).toContain('href="https://pad.example/ep_solid_oidc/logout" data-l10n-id="ep_solid_oidc.signOut"');
  });
  it('carries the WebID and name for remembered accounts, and loads the script', () => {
    const h = accountHtml({webId: 'https://pod.example/a/profile/card#me', name: 'Alice "A"', logoutUrl: '/out',
      scriptUrl: 'https://pad.example/ep_solid_oidc/accounts.js'});
    expect(h).toContain('data-webid="https://pod.example/a/profile/card#me" data-name="Alice &quot;A&quot;"');
    expect(h).toContain('<script src="https://pad.example/ep_solid_oidc/accounts.js" defer></script></li>');
  });
  it('escapes the name', () => {
    const h = accountHtml({webId: 'https://x.example/me#i', name: '"><img src=x onerror=alert(1)>', logoutUrl: '/out'});
    expect(h).not.toContain('<img');
  });
  it('escapes the WebID', () => {
    const h = accountHtml({webId: 'https://x.example/"><script>alert(1)</script>', logoutUrl: '/out'});
    expect(h).not.toContain('<script>');
  });
});
