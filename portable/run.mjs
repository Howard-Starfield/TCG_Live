import path from 'node:path';
import { readFile, mkdir, copyFile, constants } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { claimOrReuse, prepareSchema } from '../scripts/guided-launch.mjs';
import { ensureLocalDatabase, runQuietCommand } from '../scripts/local-database.mjs';
import { createUpdates } from './updates.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const root = path.resolve(app, '../..');
async function start() {
  process.chdir(root);
  process.env.TCG_PORTABLE_ROOT = root;
  try { await copyFile(path.join(app, '.env.example'), path.join(root, '.env'), constants.COPYFILE_EXCL); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  process.loadEnvFile(path.join(root, '.env'));
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid dashboard port.');
  const noBrowser = process.argv.includes('--no-browser');
  const claim = await claimOrReuse({ root, file: path.join(root, 'data/guided-instance.json'), port,
    ...(noBrowser ? { openBrowser() {} } : {}) });
  if (claim.reused) return;
  let live, database, timer;
  let quit;
  const stopped = new Promise(resolve => { quit = resolve; });
  process.stdin.once('end', quit);
  process.stdin.resume();
  process.once('SIGINT', quit);
  try {
    const current = (await readFile(path.join(app, 'version.txt'), 'utf8')).trim();
    const publicKey = await readFile(path.join(app, 'portable/release-public.pem'));
    const updates = createUpdates({ root, current, publicKey });
    void updates.check();
    timer = setInterval(() => void updates.check(), 24 * 3600000);
    const { attachPortableControls } = await import('../apps/server/dist/portable.js');
    attachPortableControls({ ...updates, quit });
    await mkdir(path.join(root, '.local/postgresql'), { recursive: true });
    database = await ensureLocalDatabase({ root, portableLayout: true, dependencies: { runtimeBinDirectory: path.join(app, 'pgsql/bin') } });
    await prepareSchema(database);
    const { runGuidedStart } = await import('../apps/server/dist/onboarding/entry.js');
    live = await runGuidedStart({ noBrowser, launcher: claim.record });
    await stopped;
  } finally {
    clearInterval(timer);
    try {
      await live?.stop();
      if (database?.managed && database.started)
        await runQuietCommand(path.join(database.binDirectory, 'pg_ctl.exe'), ['-D', database.dataDirectory, '-m', 'fast', '-w', 'stop'], 60000);
    } finally {
      await claim.release();
      process.stdin.pause();
    }
  }
}
start().catch(error => {
  // Keep connection URLs, tokens and arbitrary library messages out of the native error dialog.
  const reason = /port is occupied|different or invalid guided instance/.test(error.message)
    ? 'Close the other TCG Live instance or select a different PORT.' :
    'Check that the folder is writable, the ZIP is fully extracted and the local database can start.';
  process.stderr.write('Portable startup: ' + reason + '\n');
  process.exitCode = 1;
});
