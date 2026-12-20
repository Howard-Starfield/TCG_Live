import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ensureDependencies, ensureLocalSettings } from './dependencies.mjs';
import { PrivateFileError } from './private-files.mjs';
import { sharedWithEveryone, shareFolder, onWindows } from './windows-acl-fixture.mjs';

test('first-run settings copy the example once, only for the owner, and keep the settings the user edited', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tcg-settings-test-'));
  try {
    if (onWindows) shareFolder(root);
    const settings = path.join(root, '.env');
    await writeFile(path.join(root, '.env.example'), 'DISCORD_BOT_TOKEN=\n');
    await ensureLocalSettings(root);
    assert.equal(await readFile(settings, 'utf8'), 'DISCORD_BOT_TOKEN=\n');
    if (onWindows) assert.equal(sharedWithEveryone(settings), false, 'the bot token goes in this file');
    await writeFile(settings, 'DISCORD_BOT_TOKEN=edited\n');
    await ensureLocalSettings(root);
    assert.equal(await readFile(settings, 'utf8'), 'DISCORD_BOT_TOKEN=edited\n');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('first-run settings explain a folder that cannot hold them', async () => {
  const fail = error => ({ save() { throw error; } });
  await assert.rejects(ensureLocalSettings('/app', { ...fail(new PrivateFileError('limit .env')), read: async () => '' }),
    error => error instanceof PrivateFileError && error.message === 'limit .env');
  await assert.rejects(ensureLocalSettings('/app', { ...fail(Object.assign(Error('private detail'), { code: 'EACCES' })), read: async () => '' }),
    /writable application folder/);
});

test('dependency install runs once, repeats for a changed lock or missing package, and does not mark failures ready', async () => {
  let lock = 'lock-v1', marker, ready = true, installs = 0, failed = false;
  const options = { version: '24.22.2', platform: 'win32', arch: 'x64', log() {}, exists: () => ready,
    async read(file) { if (file.endsWith('package-lock.json')) return lock; if (!marker) throw Error('missing'); return marker; },
    async write(_file, value) { marker = value; }, async move() {}, async makeDirectory() {} };
  const install = async () => { installs++; if (failed) throw Error('private internal failure'); };
  assert.equal(await ensureDependencies('/app', install, options), true);
  assert.equal(await ensureDependencies('/app', install, options), false);
  lock = 'lock-v2';
  await ensureDependencies('/app', install, options);
  ready = false;
  await ensureDependencies('/app', install, options);
  assert.equal(installs, 3);
  const prior = marker;
  failed = true;
  await assert.rejects(ensureDependencies('/app', install, options), error => /internet\/proxy/.test(error.message) && !error.message.includes('private internal'));
  assert.equal(marker, prior);
});
