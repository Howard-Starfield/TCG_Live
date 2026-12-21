// Files that hold secrets: on Windows only the owner's account, Administrators and SYSTEM may open them.
// Node's mode 0600 does nothing there: a new file takes the access list of its folder, and a folder such as
// C:\TCG or a shared drive lets other accounts read it. The content is never encrypted (DPAPI), because the
// folder is meant to be copied between PCs: a copy takes the new folder's access list and the next launch
// closes it again. A disk moved as it is keeps the old account's list; assertPrivateFilesReadable explains that.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync,
  rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WINDOWS = process.platform === 'win32';
const SYSTEM = 'S-1-5-18';
const ADMINISTRATORS = 'S-1-5-32-544';
const BLOCKED = ['EPERM', 'EACCES', 'EBUSY'];

/** The message names the file and the remedy; it never includes file content. */
export class PrivateFileError extends Error {}

/** Every file of an installation that holds a secret: saved by the application, or typed into .env by the owner. */
export const privateFiles = root => ['.env', '.env.discord-token', 'data/guided-instance.json', 'data/voice-bots.json',
  'data/local-database.json', '.local/postgresql/credentials.json'].map(name => path.join(root, name));

/** Windows: a virus scanner, an indexer or a delete in progress can block a file for a moment. */
function retryBlocked(action) {
  for (let attempt = 0; ; attempt++) {
    try { return action(); }
    catch (error) {
      if (!WINDOWS || attempt >= 4 || !BLOCKED.includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * 2 ** attempt);
    }
  }
}

function tool(run, name, args) {
  const result = run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name), args,
    { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  if (result.status !== 0) throw new Error(`${name} failed.`);
  return result.stdout;
}

let cachedSid;
function currentSid(run) {
  cachedSid ??= /"(S-1-[\d-]+)"\s*$/.exec(tool(run, 'whoami.exe', ['/user', '/fo', 'csv', '/nh']))?.[1];
  if (!cachedSid) throw new Error('The Windows account could not be identified.');
  return cachedSid;
}

const trustedSids = run => [...new Set([currentSid(run), ADMINISTRATORS, SYSTEM])];

/** icacls writes a few well-known accounts as two letters instead of a SID. */
function shortName(sid) {
  if (/^S-1-5-21-.*-500$/.test(sid)) return 'LA';
  return { [SYSTEM]: 'SY', [ADMINISTRATORS]: 'BA', 'S-1-5-19': 'LS', 'S-1-5-20': 'NS' }[sid];
}

/** Reads the list back: drives without permissions (exFAT) can accept a change and ignore it. */
function ownerOnly(file, run) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'tcg-acl-'));
  try {
    const saved = path.join(folder, 'acl');
    tool(run, 'icacls.exe', [file, '/save', saved, '/q']);
    // "P" means the list is the file's own, so later changes to the folder do not reach it. Audit settings
    // (S:...) may follow the access list on the same line, for example "S:AI" when the folder's are inherited.
    const list = /^D:(?:AI|AR)*P(?:AI|AR)*((?:\([^()]*\))+)(?:S:\S*)?\s*$/m.exec(readFileSync(saved, 'utf16le'));
    if (!list) return false;
    const trusted = trustedSids(run).flatMap(sid => [sid, shortName(sid)]);
    return list[1].slice(1, -1).split(')(').every(entry => trusted.includes(entry.split(';')[5]));
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

function restrict(target, rights, run) {
  tool(run, 'icacls.exe', [target, '/inheritance:r', '/grant:r', ...trustedSids(run).map(sid => `*${sid}:${rights}`), '/q']);
}

/** An empty file only its owner can open, inside a folder only its owner can open; so nobody can open it early. */
function createStaged(folder, name, run) {
  const staged = path.join(folder, 'secret');
  if (WINDOWS) {
    try {
      restrict(folder, '(OI)(CI)F', run);
      closeSync(openSync(staged, 'wx', 0o600));
      restrict(staged, 'F', run);
      if (!ownerOnly(staged, run)) throw new Error('The access list was not applied.');
    } catch {
      throw new PrivateFileError(`TCG Live could not limit ${name} to your Windows account, so nothing was saved or changed. ` +
        'Keep the TCG Live folder on a local NTFS drive, in a place your account owns, and try again.');
    }
  }
  return staged;
}

/** Fails with EEXIST when the file exists. */
function publishExclusive(staged, file) {
  try { linkSync(staged, file); }
  catch (error) {
    if (error.code === 'EEXIST') throw error;
    // Filesystems without hard links: reserve the name, then replace the empty placeholder.
    closeSync(openSync(file, 'wx', 0o600));
    try { retryBlocked(() => renameSync(staged, file)); }
    catch (cause) { rmSync(file, { force: true }); throw cause; }
  }
}

/** Saves complete content atomically. With `exclusive` an existing file is kept and EEXIST is thrown. */
export function writePrivateFile(file, content, { exclusive = false, run = spawnSync } = {}) {
  if (exclusive && existsSync(file)) throw Object.assign(new Error('The file exists.'), { code: 'EEXIST' });
  // Beside the target, because a rename or hard link needs the same drive.
  const folder = path.join(path.dirname(file), `.private-${randomUUID()}`);
  mkdirSync(folder, { mode: 0o700 });
  try {
    const staged = createStaged(folder, path.basename(file), run);
    const handle = openSync(staged, 'w', 0o600);
    try { writeFileSync(handle, content); fsyncSync(handle); }
    finally { closeSync(handle); }
    if (exclusive) publishExclusive(staged, file);
    else retryBlocked(() => renameSync(staged, file));
  } finally { rmSync(folder, { recursive: true, force: true, maxRetries: 3 }); }
}

/** Stops with a repair command when another account's access list locks this one out. Changes nothing. */
export function assertPrivateFilesReadable(files) {
  if (!WINDOWS) return;
  const locked = files.filter(file => {
    try { retryBlocked(() => closeSync(openSync(file, 'r'))); return false; }
    catch (error) { return error.code === 'EPERM' || error.code === 'EACCES'; }
  });
  if (!locked.length) return;
  throw new PrivateFileError(`Your Windows account cannot open ${locked.map(file => path.basename(file)).join(', ')}. ` +
    'Another account protected them, for example on the PC this drive came from. Nothing was changed. ' +
    'Open Command Prompt with "Run as administrator", run this command and start TCG Live again: ' +
    locked.map(file => `icacls "${file}" /reset`).join(' & '));
}

/** Closes files saved by an older version or copied from another folder. Call only while nothing else writes them. */
export function protectPrivateFiles(files) {
  if (!WINDOWS) return;
  for (const file of files) {
    if (!existsSync(file)) continue;
    try { if (ownerOnly(file, spawnSync)) continue; }
    catch { /* Not verifiable: replacing the file either works or reports why. */ }
    let content;
    try { content = retryBlocked(() => readFileSync(file)); }
    catch { throw new PrivateFileError(`${path.basename(file)} could not be read, so it could not be protected. Close programs that use it and start TCG Live again.`); }
    try { writePrivateFile(file, content); }
    catch (error) {
      if (error instanceof PrivateFileError) throw error;
      throw new PrivateFileError(`${path.basename(file)} can be read by other Windows accounts and could not be replaced. Close programs that use it, check that the folder is writable and start TCG Live again.`);
    }
  }
}
