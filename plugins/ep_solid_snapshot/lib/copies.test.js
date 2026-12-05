import {describe, it, expect} from 'vitest';
import {readFileSync} from 'node:fs';

// ep_solid_snapshot carries copies of three files of ep_solid_collective (separate packages cannot
// share code). Without this test a fix in one is silently missing in the other.
const body = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').split('\n').filter((l) => !l.startsWith('// Copied from')).join('\n');

describe('copied files stay equal', () => {
  for (const f of ['collective', 'roster', 'agent']) {
    it(`lib/${f}.js`, () => {
      expect(body(`./${f}.js`)).toBe(body(`../../ep_solid_collective/lib/${f}.js`));
    });
  }
});
