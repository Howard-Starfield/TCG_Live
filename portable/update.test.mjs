import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createUpdates, newer } from './updates.mjs';

test('reject invalid signatures, old versions and changed archive bytes before switching', async () => {
  assert.equal(newer('1.10.0','1.9.9'), true);
  for (const version of ['1.0.0','0.9.9','1.2.3-pre','../2.0.0']) assert.equal(newer(version,'1.0.0'),false);
  const root = await mkdtemp(path.join(tmpdir(),'tcg-update-'));
  const key = generateKeyPairSync('ed25519');
  const version = '1.1.0', size = 4, sha256 = '0'.repeat(64);
  let signature = '';
  const updater = createUpdates({ root, current: '1.0.0', publicKey: key.publicKey,
    fetchImpl: async url => url.endsWith('/latest') ? Response.json({ tag_name: 'v'+version }) :
      url.endsWith('.json') ? Response.json({ version, size, sha256, signature }) : new Response('test') });
  try {
    await mkdir(path.join(root,'versions'));
    await writeFile(path.join(root,'current.txt'),'1.0.0');
    await updater.check();
    assert.equal(updater.status().version,null);
    signature = sign(null,Buffer.from([version,size,sha256].join('\n')), key.privateKey).toString('base64');
    await updater.check();
    assert.equal(updater.status().state,'available');
    await assert.rejects(updater.install('other'));
    await assert.rejects(updater.install(version));
    assert.equal(updater.status().state,'failed');
    assert.equal(await readFile(path.join(root,'current.txt'),'utf8'),'1.0.0');
  } finally { await rm(root,{ recursive:true,force:true }); }
});
