/**
 * End-to-end: member in, outsider out, removal bites mid-session. Needs a running Etherpad with
 * the plugins (scripts/smoke.sh builds the whole setup) and a throwaway CSS with the cast:
 *
 *   CAST=/path/cast.json PAD=http://localhost:9001 CSS=http://localhost:3456/ node test/e2e/gate.mjs
 *
 * cast.json: {"coll": {id, secret, pod}, "alice": {...}, "mallory": {...}} (test/e2e/cast.mjs makes it).
 * Prints one line per check and exits non-zero on the first failure.
 */
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import {Session} from '@inrupt/solid-client-authn-node';

const PAD = process.env.PAD || 'http://localhost:9001';
const CSS = process.env.CSS || 'http://localhost:3456/';
const cast = JSON.parse(readFileSync(process.env.CAST, 'utf8'));
let failed = false;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed = true; };

const signInAndOpen = async (browser, who, pad) => {
  const page = await (await browser.newContext()).newPage();
  const response = await page.goto(`${PAD}/p/${pad}`);
  if (page.url().startsWith(CSS)) {
    await page.fill('input[name=email]', `${who}@t.invalid`);
    await page.fill('input[name=password]', `${who}-password`);
    await page.click('button:has-text("Log in")');
    await page.waitForURL(/consent|9001/);
    const authorize = page.locator('button:has-text("Authorize")');
    if (await authorize.count()) await authorize.click();
    await page.waitForURL((u) => u.href.startsWith(PAD), {timeout: 15000});
  }
  return {page, response};
};

const type = async (page, text) => {
  const inner = page.frameLocator('iframe[name=ace_outer]').frameLocator('iframe[name=ace_inner]');
  await inner.locator('body').click();
  await page.keyboard.type(text);
};
const body = async (page) => page.frameLocator('iframe[name=ace_outer]').frameLocator('iframe[name=ace_inner]').locator('body').innerText();

// The owner edits the roster with its own signed-in fetch.
const owner = new Session();
await owner.login({clientId: cast.coll.id, clientSecret: cast.coll.secret, oidcIssuer: CSS});
const putRoster = async (...webIds) => {
  const members = webIds.map((w) => `<${w}>`).join(', ');
  const res = await owner.fetch(cast.coll.pod + 'collective/members.ttl', {
    method: 'PUT', headers: {'Content-Type': 'text/turtle'},
    body: `@prefix foaf: <http://xmlns.com/foaf/0.1/>.\n${members ? `<../collective.ttl#spike> foaf:member ${members}.` : ''}`,
  });
  if (!res.ok) throw new Error(`roster PUT ${res.status}`);
};
const ttl = Number(process.env.ROSTER_TTL_SECONDS || 2) * 1000;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch(process.env.CHROMIUM ? {executablePath: process.env.CHROMIUM} : {});
try {
  await putRoster(cast.alice.webId);
  await pause(ttl + 500);

  const a = await signInAndOpen(browser, 'alice', 'gate');
  const seen = [];
  a.page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) seen.push(`${m.type()}: ${m.text()}`); });
  a.page.on('pageerror', (e) => seen.push(`pageerror: ${e.message}`));
  a.page.on('response', (r) => { if (r.url().includes('ep_solid_snapshot')) seen.push(`${r.status()} ${r.url()}`); });
  await a.page.locator('iframe[name=ace_outer]').waitFor({timeout: 20000});
  await a.page.waitForSelector('#editorcontainer.initialized', {timeout: 20000}); // typing before this is lost
  const popup = a.page.locator('button:has-text("I\'ve saved it")'); // Etherpad's one-time pad-deletion-token popup takes focus
  if (await popup.first().isVisible()) await popup.first().click();
  // The first keystrokes are sometimes lost while the editor settles (seen 1 run in 8, in the
  // test only): type again if they did not land.
  for (let attempt = 0; attempt < 3 && !(await body(a.page)).includes('hello from alice'); attempt++) {
    await type(a.page, 'hello from alice');
    for (let i = 0; i < 12 && !(await body(a.page)).includes('hello from alice'); i++) await pause(250);
  }
  check((await body(a.page)).includes('hello from alice'), 'a member signs in with her WebID and edits');

  if (process.env.SHOTS) { // look at it: the skin is judged by eye as well as by the audit
    await a.page.screenshot({path: `${process.env.SHOTS}/pad-desktop.png`});
    await a.page.setViewportSize({width: 390, height: 780});
    await pause(800);
    await a.page.screenshot({path: `${process.env.SHOTS}/pad-phone.png`});
    await a.page.setViewportSize({width: 1280, height: 720});
  }

  // Snapshots: the toolbar button, then the timer. The pod is read with the owner's session.
  const dismiss = a.page.locator('button:has-text("I\'ve saved it")'); // Etherpad's one-time pad-deletion-token popup
  if (await dismiss.first().isVisible()) await dismiss.first().click();
  const podFile = async () => {
    const r = await owner.fetch(cast.coll.pod + 'collective/snapshots/pad/gate.md');
    return r.ok ? r.text() : null;
  };
  const toast = async (re) => {
    const ok = await a.page.locator('.gritter-item').filter({hasText: re}).first().waitFor({timeout: 10000}).then(() => true, () => false);
    if (!ok) {
      console.log('  toasts seen:', JSON.stringify(await a.page.locator('.gritter-item').allInnerTexts()), '\n  page said:', JSON.stringify(seen.filter((x) => !/Could not find string/.test(x)).slice(-8)));
      if (process.env.SHOTS) await a.page.screenshot({path: `${process.env.SHOTS}/button-fail.png`});
    }
    return ok;
  };
  await pause(2000); // let the changeset reach the server: a save reads the server's copy
  await a.page.locator('li[data-key=solidPadSave]').click();
  check(await toast(/Saved/), 'the toolbar button says it saved');
  const saved = await podFile();
  if (!saved || !saved.includes('from alice')) console.log('  file was:', JSON.stringify(saved && saved.slice(0, 400)));
  check(!!saved && saved.includes('from alice') && saved.startsWith('---\nsource:'), 'the snapshot is on the collective pod as Markdown with a header');
  const readAs = async (who) => { const s = new Session(); await s.login({clientId: cast[who].id, clientSecret: cast[who].secret, oidcIssuer: CSS}); const r = await s.fetch(cast.coll.pod + 'collective/snapshots/pad/gate.md'); await s.logout(); return r.status; };
  for (let i = 0; i < 20 && (await readAs('alice')) !== 200; i++) await pause(1000); // the ACL follows the roster within a few seconds
  check((await readAs('alice')) === 200 && (await readAs('mallory')) === 403, 'a member can read the snapshot on the pod, an outsider cannot');
  await pause(5500); // the button is throttled per pad
  await a.page.locator('li[data-key=solidPadSave]').click();
  check(await toast(/Already saved/), 'a second press with no change writes nothing');
  await type(a.page, ' and a later edit');
  const waited = Date.now();
  let later = null;
  while (Date.now() - waited < 20000 && !(later = await podFile())?.includes('a later edit')) await pause(500);
  check(!!later && later.includes('a later edit'), 'the timer saves an edited pad after it has been idle');

  if (process.env.SHOTS) { // a formatted pad for the Turndown / ep_markdown comparison (docs/spike.md)
    await type(a.page, '');
    const k = a.page.keyboard;
    await k.press('Control+End'); await k.press('Enter');
    await k.press('Control+b'); await k.type('bold words'); await k.press('Control+b'); await k.type(' then '); await k.press('Control+i'); await k.type('italic'); await k.press('Control+i');
    await k.press('Enter');
    await a.page.locator('.buttonicon-insertunorderedlist').first().click();
    await k.type('first item'); await k.press('Enter'); await k.type('second item'); await k.press('Tab'); await k.press('Enter'); await k.press('Enter');
    await pause(1500);
    await a.page.locator('li[data-key=solidPadSave]').click();
    await pause(6000);
    later = await podFile();
  }

  if (process.env.SHOTS) { // how both Markdown routes fare on formatting: Turndown (ours) against ep_markdown
    const html = await (await a.page.request.get(`${PAD}/p/gate/export/html`)).text();
    const md = await (await a.page.request.get(`${PAD}/p/gate/export/markdown`)).text();
    const {writeFileSync} = await import('node:fs');
    writeFileSync(`${process.env.SHOTS}/export.html`, html);
    writeFileSync(`${process.env.SHOTS}/ep_markdown.md`, md);
    writeFileSync(`${process.env.SHOTS}/turndown.md`, later ?? '');
  }

  const m = await signInAndOpen(browser, 'mallory', 'gate');
  const text = await m.page.innerText('body').catch(() => '');
  check(/Forbidden/i.test(text) && (await m.page.locator('iframe[name=ace_outer]').count()) === 0, 'an outsider who signs in is refused');

  // Removal: alice keeps her tab open, is taken off the roster, and her next keystroke is dropped.
  await putRoster();
  await pause(ttl + 500);
  await type(a.page, ' AFTER-REMOVAL');
  await pause(1500);
  const check2 = await owner.fetch(cast.coll.pod + 'collective/members.ttl');
  const reread = await signInAndOpen(browser, 'alice', 'gate');
  const readText = await reread.page.innerText('body').catch(() => '');
  check(/Forbidden/i.test(readText), 'a removed member is refused on the next page load');
  check(!(await check2.text()).includes(cast.alice.webId), 'roster no longer lists her');
  const disconnected = await a.page.evaluate(() => document.body.innerText.toLowerCase().includes('disconnected') || document.querySelector('.disconnected, #connectivity .disconnected') != null || document.documentElement.className.includes('disconnected'));
  check(disconnected, 'a removed member\'s open tab is disconnected (her keystrokes stop)');
} finally {
  await browser.close();
  await owner.logout().catch(() => {});
}
process.exit(failed ? 1 : 0);
