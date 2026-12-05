/**
 * A throwaway Community Solid Server: file storage in a temp dir, gone when the run ends.
 * Same pattern as solid-backoffice `test/pods/server.ts`. Never point tests at a real provider.
 *
 * Two things found the hard way:
 *  - not under NODE_ENV=test: CSS's OIDC discovery then answers 500 ("jest is not defined");
 *  - the sandbox's https_proxy makes Etherpad (undici ProxyAgent) ignore NO_PROXY, so localhost
 *    fails; the child gets a clean environment.
 */
import {spawn} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

export const startServer = async (port = Number(process.env.PODS_PORT ?? 3456)) => {
  const base = `http://localhost:${port}/`;
  const dir = mkdtempSync(join(tmpdir(), 'solid-pad-css-'));
  const child = spawn(resolve(process.cwd(), 'node_modules/.bin/community-solid-server'),
      ['-p', String(port), '-b', base, '-c', '@css:config/default.json', '-f', dir, '-l', 'warn'],
      {stdio: ['ignore', 'ignore', 'pipe'], env: {PATH: process.env.PATH, HOME: process.env.HOME}});
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += String(d); });
  const deadline = Date.now() + 90_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`The test server exited:\n${stderr}`);
    try { if ((await fetch(base + '.account/', {headers: {Accept: 'application/json'}})).ok) break; } catch { /* not yet */ }
    if (Date.now() > deadline) { child.kill(); throw new Error(`The test server did not start in 90 s:\n${stderr}`); }
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    base,
    stop: () => new Promise((done) => {
      const clean = () => { rmSync(dir, {recursive: true, force: true}); done(); };
      if (child.exitCode !== null) return clean();
      child.once('exit', clean); child.kill();
    }),
  };
};
