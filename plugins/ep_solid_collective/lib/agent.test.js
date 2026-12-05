import {describe, it, expect} from 'vitest';
import {createAgent} from './agent';

// A fake of @inrupt's Session: each login is a new token that lasts `life` ms on the fake clock.
const make = ({life = 600_000, statuses = []} = {}) => {
  let clock = 0;
  const logins = [];
  const queue = [...statuses];
  class Session {
    constructor() { this.info = {isLoggedIn: false}; this.n = 0; }
    async login() {
      logins.push(this);
      this.n = logins.length;
      this.info = {isLoggedIn: true, webId: 'https://pod.example/agent#me', expirationDate: clock + life};
    }
    async fetch() {
      if (clock >= this.info.expirationDate) return new Response('expired', {status: 401});
      return new Response(`login ${this.n}`, {status: queue.length ? queue.shift() : 200});
    }
  }
  const agent = createAgent({clientId: 'i', clientSecret: 's', oidcIssuer: 'https://pod.example/', loadSession: Session, now: () => clock});
  return {agent, logins, tick: (ms) => { clock += ms; }};
};

describe('agent', () => {
  it('signs in once and reuses the session', async () => {
    const {agent, logins} = make();
    await agent.fetch('https://pod.example/a');
    await agent.fetch('https://pod.example/b');
    expect(logins).toHaveLength(1);
  });

  it('signs in again before the token runs out (client credentials have no refresh token)', async () => {
    const {agent, logins, tick} = make({life: 600_000});
    await agent.fetch('https://pod.example/a');
    tick(580_000); // inside the 30 s margin
    const res = await agent.fetch('https://pod.example/a');
    expect(res.status).toBe(200);
    expect(logins).toHaveLength(2);
  });

  it('this broke before: a session past its expiry kept answering 401 for every roster read', async () => {
    const {agent, tick} = make({life: 600_000});
    await agent.fetch('https://pod.example/a');
    tick(3_600_000);
    expect((await agent.fetch('https://pod.example/a')).status).toBe(200);
  });

  it('retries once on a 401, with a fresh sign-in', async () => {
    const {agent, logins} = make({statuses: [200, 401]});
    await agent.fetch('https://pod.example/a');
    const res = await agent.fetch('https://pod.example/a');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('login 2');
    expect(logins).toHaveLength(2);
  });

  it('gives a second 401 back instead of looping', async () => {
    const {agent, logins} = make({statuses: [401, 401]});
    expect((await agent.fetch('https://pod.example/a')).status).toBe(401);
    expect(logins).toHaveLength(2);
  });

  it('one sign-in for a burst of requests', async () => {
    const {agent, logins} = make();
    await Promise.all([1, 2, 3, 4].map((i) => agent.fetch(`https://pod.example/${i}`)));
    expect(logins).toHaveLength(1);
  });
});
