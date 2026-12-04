import {startServer} from './server.mjs';
import {createCast} from './cast.mjs';

let server;
export async function setup(project) {
  server = await startServer();
  project.provide('base', server.base);
  const cast = await createCast(server.base);
  const {owner, ...plain} = cast;
  await owner.logout();
  project.provide('cast', plain);
}
export async function teardown() { await server?.stop(); }
