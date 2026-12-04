/**
 * Starts a throwaway CSS with the cast and writes cast.json for gate.mjs, then waits (Ctrl-C ends it).
 *   node test/e2e/cast.mjs /tmp/cast.json
 */
import {writeFileSync} from 'node:fs';
import {startServer} from '../pods/server.mjs';
import {createCast} from '../pods/cast.mjs';

const server = await startServer();
const {owner, ...plain} = await createCast(server.base);
await owner.logout();
writeFileSync(process.argv[2] || 'cast.json', JSON.stringify(plain, null, 1));
console.log(`CSS at ${server.base}, cast written. Ctrl-C to stop.`);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await server.stop(); process.exit(0); });
setInterval(() => {}, 1 << 30);
