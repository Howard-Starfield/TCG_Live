import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { onWindows, sharedWithEveryone, shareFolder } from '../../../../scripts/windows-acl-fixture.mjs';
import { configuredToken, DiscordTokenStore } from './token-store.js';

test('a bot token saved in a folder other Windows accounts can read stays private to its owner',
  { skip: !onWindows && 'Windows permissions only' }, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'tcg-token-test-'));
    try {
      shareFolder(root);
      new DiscordTokenStore(root, null).save('ABCD.synthetic-secret.1234');
      assert.equal(sharedWithEveryone(path.join(root, '.env.discord-token')), false);
      assert.equal(configuredToken(root, null), 'ABCD.synthetic-secret.1234');
      assert.deepEqual(await readdir(root), ['.env.discord-token']);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
