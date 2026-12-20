import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, mkdir, copyFile, constants, rename, writeFile, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { claimOrReuse, prepareSchema } from '../scripts/guided-launch.mjs';
import { ensureLocalDatabase, runQuietCommand } from '../scripts/local-database.mjs';
import { PrivateFileError } from '../scripts/private-files.mjs';
import { dashboardFiles, verifyDashboard } from './dashboard-check.mjs';
import { refreshBootstrap } from './bootstrap.mjs';
import { createUpdates } from './updates.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const root = path.resolve(app, '../..');
async function start() {
  // Compatibility bridge for the original 1.0.0 EXE, which invokes this script directly.
  if (!process.argv.includes('--hosted')) {
    const args = process.argv.includes('--no-browser') ? ['--no-browser'] : [];
    const host = spawn(path.join(app, 'portable', 'Host.exe'), args, { detached: true, stdio: 'ignore', cwd: root });
    await new Promise((resolve, reject) => { host.once('spawn', resolve); host.once('error', reject); });
    host.unref();
    return;
  }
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
  let restart = false;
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
    attachPortableControls({ ...updates, quit, restart: () => { restart = true; quit(); } });
    const trial = process.argv.includes('--trial');
    const { runGuidedStart, openDefaultBrowser } = await import('../apps/server/dist/onboarding/entry.js');
    const files = trial ? await dashboardFiles(app) : [];
    if (trial) {
      // Failures before this marker can return to the old version. After it, retry the candidate.
      await writeFile(path.join(app, '.database-transition'), current);
    }
    await mkdir(path.join(root, '.local/postgresql'), { recursive: true });
    database = await ensureLocalDatabase({ root, portableLayout: true, dependencies: { runtimeBinDirectory: path.join(app, 'pgsql/bin') } });
    await prepareSchema(database);
    let canOpen = !trial;
    let waitingUrl;
    live = await runGuidedStart({ noBrowser, launcher: claim.record, openBrowser: url => {
      if (canOpen) openDefaultBrowser(url);
      else waitingUrl = url;
    } });
    if (trial) {
      await verifyDashboard(port, files);
      const pointer = path.join(root, '.current-' + randomUUID());
      try {
        await writeFile(pointer, current + '\n', { flag: 'wx' });
        await rename(pointer, path.join(root, 'current.txt'));
      } finally { await unlink(pointer).catch(() => {}); }
      await unlink(path.join(root, 'next.txt'));
      await unlink(path.join(app, '.database-transition'));
      canOpen = true;
      if (waitingUrl) openDefaultBrowser(waitingUrl);
    }
    if (await refreshBootstrap(root, app) === 'deferred')
      process.stderr.write('TCG Live will retry the launcher update on the next start.\n');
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
  if (restart) process.exitCode = 42;
}
start().catch(error => {
  // Keep connection URLs, tokens and arbitrary library messages out of the native error dialog.
  const reason = error instanceof PrivateFileError ? error.message :
    /port is occupied|different or invalid guided instance/.test(error.message)
    ? 'Close the other TCG Live instance or select a different PORT.' :
    'Check that the folder is writable, the ZIP is fully extracted and the local database can start.';
  process.stderr.write('Portable startup: ' + reason + '\n');
  process.exitCode = 1;
});
