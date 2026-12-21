import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claimOrReuse } from './guided-launch.mjs';
import { assertPrivateFilesReadable, PrivateFileError, privateFiles, protectPrivateFiles, writePrivateFile } from './private-files.mjs';
import { giveToAnotherAccount, icacls, onWindows, sharedWithEveryone, shareFolder } from './windows-acl-fixture.mjs';

const windowsOnly = { skip: !onWindows && 'Windows permissions only' };
const SECRET = 'synthetic-secret-value';

const inSharedFolder = async run => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tcg-private-test-'));
  shareFolder(root);
  await mkdir(path.join(root, 'data'));
  await mkdir(path.join(root, '.local', 'postgresql'), { recursive: true });
  try { return await run(root); }
  finally { await rm(root, { recursive: true, force: true }); }
};

test('a secret written to a folder other accounts can read is readable only by its owner', windowsOnly, async () =>
  inSharedFolder(async root => {
    const file = path.join(root, 'data', 'secret.json');
    await writeFile(file, 'old');
    assert.equal(sharedWithEveryone(file), true, 'an ordinary file inherits access for everyone');
    writePrivateFile(file, SECRET);
    assert.equal(sharedWithEveryone(file), false);
    assert.equal(await readFile(file, 'utf8'), SECRET);
    assert.deepEqual(await readdir(path.dirname(file)), ['secret.json'], 'no staging files are left');
  }));

test('an exclusive write never replaces an existing file', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tcg-private-test-'));
  try {
    const file = path.join(root, 'secret.json');
    writePrivateFile(file, 'first', { exclusive: true });
    assert.throws(() => writePrivateFile(file, 'second', { exclusive: true }), { code: 'EEXIST' });
    assert.equal(await readFile(file, 'utf8'), 'first');
    assert.deepEqual(await readdir(root), ['secret.json']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('nothing is saved when Windows permissions cannot be applied', windowsOnly, async () =>
  inSharedFolder(async root => {
    const file = path.join(root, 'data', 'secret.json');
    const expected = error => error instanceof PrivateFileError && /secret\.json/.test(error.message) &&
      /NTFS/.test(error.message) && !error.message.includes(SECRET);
    assert.throws(() => writePrivateFile(file, SECRET, { run: () => ({ status: 1, stdout: '' }) }), expected);
    // A drive without permissions (exFAT) may accept the change and ignore it.
    const ignored = (command, args, options) => args.includes('/inheritance:r') ? { status: 0, stdout: '' } :
      spawnSync(command, args, options);
    assert.throws(() => writePrivateFile(file, SECRET, { run: ignored }), expected);
    assert.deepEqual(await readdir(path.dirname(file)), []);
  }));

test('an access list followed by audit flags (S:AI) still counts as owner-only', windowsOnly, async () =>
  inSharedFolder(async root => {
    // icacls /save writes "D:PAI(...)S:AI" when the folder's audit settings inherit; 1.0.4 refused to start there.
    const withAuditFlags = (command, args, options) => {
      const result = spawnSync(command, args, options);
      const save = args.indexOf('/save');
      if (save >= 0 && result.status === 0) {
        const saved = args[save + 1];
        writeFileSync(saved, readFileSync(saved, 'utf16le').replace(/(D:[^\r\n]*\))(\r?\n|$)/, '$1S:AI$2'), 'utf16le');
      }
      return result;
    };
    const file = path.join(root, 'data', 'secret.json');
    writePrivateFile(file, SECRET, { run: withAuditFlags });
    assert.equal(await readFile(file, 'utf8'), SECRET);
    assert.equal(sharedWithEveryone(file), false);
  }));

test('startup closes existing secret files and keeps their content, also after a copy to another folder', windowsOnly, async () =>
  inSharedFolder(async root => {
    for (const file of privateFiles(root)) await writeFile(file, SECRET);
    protectPrivateFiles(privateFiles(root));
    await inSharedFolder(async moved => {
      for (const [index, file] of privateFiles(root).entries()) await copyFile(file, privateFiles(moved)[index]);
      protectPrivateFiles(privateFiles(moved));
      for (const file of [...privateFiles(root), ...privateFiles(moved)]) {
        assert.equal(sharedWithEveryone(file), false, path.basename(file));
        assert.equal(await readFile(file, 'utf8'), SECRET);
      }
    });
  }));

test('files locked to another PC account stop the launch with a repair command that works', windowsOnly, async () =>
  inSharedFolder(async root => {
    const options = { root, file: path.join(root, 'data', 'guided-instance.json'), port: 34567, occupied: async () => false };
    const locked = privateFiles(root);
    for (const file of locked) { await writeFile(file, SECRET); giveToAnotherAccount(file); }
    let message = '';
    await assert.rejects(claimOrReuse(options), error => {
      message = error.message;
      return error instanceof PrivateFileError && !message.includes(SECRET) && !message.includes('\n');
    });
    for (const file of locked) {
      assert.ok(message.includes(`icacls "${file}" /reset`), path.basename(file));
      icacls(file, '/reset', '/q');
    }
    assertPrivateFilesReadable(locked);
    protectPrivateFiles(locked);
    for (const file of locked) {
      assert.equal(await readFile(file, 'utf8'), SECRET, 'nothing was lost');
      assert.equal(sharedWithEveryone(file), false);
    }
  }));

test('a launch protects its own record and the saved tokens, settings and database credentials', windowsOnly, async () =>
  inSharedFolder(async root => {
    const file = path.join(root, 'data', 'guided-instance.json');
    const saved = ['.env', '.env.discord-token', 'data/voice-bots.json', 'data/local-database.json',
      '.local/postgresql/credentials.json'].map(name => path.join(root, name));
    for (const name of saved) await writeFile(name, SECRET);
    const claim = await claimOrReuse({ root, file, port: 34567, occupied: async () => false });
    try {
      for (const name of [file, ...saved]) assert.equal(sharedWithEveryone(name), false, path.relative(root, name));
    } finally { await claim.release(); }
    for (const name of saved) assert.equal(await readFile(name, 'utf8'), SECRET);
  }));
