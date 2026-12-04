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
  const res = await owner.fetch(cast.coll.pod + 'membres.ttl', {
    method: 'PUT', headers: {'Content-Type': 'text/turtle'},
    body: `@prefix foaf: <http://xmlns.com/foaf/0.1/>.\n${members ? `<config.ttl#spike> foaf:member ${members}.` : ''}`,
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
  await a.page.locator('iframe[name=ace_outer]').waitFor({timeout: 20000});
  await type(a.page, 'hello from alice');
  await pause(500);
  check((await body(a.page)).includes('hello from alice'), 'a member signs in with her WebID and edits');

  if (process.env.SHOTS) { // look at it: the skin is judged by eye as well as by the audit
    await a.page.screenshot({path: `${process.env.SHOTS}/pad-desktop.png`});
    await a.page.setViewportSize({width: 390, height: 780});
    await pause(800);
    await a.page.screenshot({path: `${process.env.SHOTS}/pad-phone.png`});
    await a.page.setViewportSize({width: 1280, height: 720});
  }

  const m = await signInAndOpen(browser, 'mallory', 'gate');
  const text = await m.page.innerText('body').catch(() => '');
  check(/Forbidden/i.test(text) && (await m.page.locator('iframe[name=ace_outer]').count()) === 0, 'an outsider who signs in is refused');

  // Removal: alice keeps her tab open, is taken off the roster, and her next keystroke is dropped.
  await putRoster();
  await pause(ttl + 500);
  await type(a.page, ' AFTER-REMOVAL');
  await pause(1500);
  const check2 = await owner.fetch(cast.coll.pod + 'membres.ttl');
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
