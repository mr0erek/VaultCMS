// A disposable loopback database for one suite at a time. Never read api/.env,
// connect to an existing mongod, or start a browser unless explicitly requested.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const suites = new Map([
  ['smoke', 'api/test/security.test.mjs'],
  ['access', 'api/test/access.test.mjs'],
  ['rss', 'api/test/rss.test.mjs'],
  ['api', 'api/test/*.test.mjs'],
  ['storage', 'api/test/connections.test.mjs'],
  ['backup', 'api/test/backup.test.mjs'],
  ['setup', 'api/test/setup.test.mjs'],
  ['publishing', 'api/test/publishing.test.mjs'],
  ['drafts', 'api/test/drafts.test.mjs'],
  ['browser', 'test/browser.test.mjs'],
  ['obsidian', 'obsidian/test.mjs'],
]);
const suite = suites.get(process.argv[2] ?? 'smoke');
const pattern=process.argv[3];
if (!suite || process.argv.length > 4) throw Error(`Choose ${[...suites.keys()].join(', ')} and an optional test name pattern.`);
const mongod = process.env.MONGOD_PATH || 'mongod';
if (process.env.MONGOD_PATH && !isAbsolute(mongod)) throw Error('MONGOD_PATH must be an absolute executable path.');
const cwd = fileURLToPath(new URL('../', import.meta.url));
for (const file of ['api/dist/app.js', 'web/dist/index.html']) {
  await access(join(cwd,file)).catch(()=>{ throw Error('Run npm run build --prefix apps first.'); });
}

const host = '127.0.0.1';
const reservation = createServer().listen(0, host);
await once(reservation, 'listening');
const {port} = reservation.address();
await new Promise(resolve => reservation.close(resolve));
const dbpath = await mkdtemp(join(tmpdir(),'vaultcms-native-'));
let database, tests, interrupted = false;
function interrupt() {
  interrupted = true;
  tests?.kill();
  database?.kill();
}
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
try {
  database = spawn(mongod, [
    '--bind_ip', host, '--port', String(port), '--dbpath', dbpath,
    '--wiredTigerCacheSizeGB', '0.25',
    ...(process.platform === 'win32' ? [] : ['--nounixsocket']),
  ], {stdio:['ignore','pipe','inherit'], windowsHide:true});
  // Require a successful bind from this child before handing the URI to tests.
  await new Promise((resolve,reject) => {
    const timer = setTimeout(()=>reject(Error('MongoDB startup timed out.')),60000);
    let output = '';
    database.once('error',()=>{ clearTimeout(timer);reject(Error('Cannot launch mongod. Check PATH or MONGOD_PATH.')); });
    database.once('exit',()=>{
      clearTimeout(timer);
      tests?.kill();
      reject(Error('Disposable MongoDB exited before startup.'));
    });
    function ready(chunk) {
      output = (output + chunk).slice(-8192);
      if (!output.includes('Waiting for connections')) return;
      clearTimeout(timer);
      database.stdout.off('data',ready);
      database.stdout.resume();
      resolve();
    }
    database.stdout.on('data',ready);
  });
  if (interrupted || database.exitCode !== null) throw Error('Database stopped.');
  tests = spawn(process.execPath, ['--test','--test-concurrency=1',...(pattern?[`--test-name-pattern=${pattern}`]:[]),suite], {
    cwd, stdio:'inherit', env:{...process.env, TEST_MONGODB_URI:`mongodb://${host}:${port}`},
  });
  const [status] = await once(tests,'exit');
  process.exitCode = status ?? 1;
} finally {
  if (database?.pid && database.exitCode === null && database.signalCode === null) {
    const stopped = once(database,'exit');
    database.kill();
    await stopped;
  }
  await rm(dbpath,{force:true,recursive:true,maxRetries:5});
}
