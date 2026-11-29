import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { versionPattern } from './updates.mjs';

const [mode, version, archive] = process.argv.slice(2);
const folder = path.join(process.env.LOCALAPPDATA, 'TCG Live Release');
const keyPath = path.join(folder, 'release-key.dpapi');
const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
function protect(input, operation) {
  const body = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; " +
    '$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); ' +
    '[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::' +
    operation + '($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))';
  const result = spawnSync(powershell, ['-NoProfile','-NonInteractive','-Command',body],
    { input, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error('Cannot access the user-protected release key.');
  return result.stdout.trim();
}
const publicFile = new URL('./release-public.pem', import.meta.url);
if (mode === 'init' && !existsSync(keyPath)) {
  if (existsSync(publicFile)) throw new Error('Restore the existing release signing key first.');
  mkdirSync(folder, { recursive: true });
  const { privateKey } = generateKeyPairSync('ed25519');
  const encoded = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  writeFileSync(keyPath, protect(encoded,'Protect'), { flag: 'wx', mode: 0o600 });
}
const privateKey = createPrivateKey({ key: Buffer.from(protect(readFileSync(keyPath,'utf8'),'Unprotect'),'base64'),
  type: 'pkcs8', format: 'der' });
const pem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });
if (mode === 'init' && !existsSync(publicFile)) writeFileSync(publicFile,pem,{ flag: 'wx' });
if (readFileSync(publicFile,'utf8').replaceAll('\r','') !== pem) throw new Error('Wrong release key.');
if (mode === 'sign') {
  if (!versionPattern.test(version)) throw new Error('Invalid version.');
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(archive)) { hash.update(chunk); size += chunk.length; }
  const sha256 = hash.digest('hex');
  const signature = sign(null, Buffer.from([version,size,sha256].join('\n')),privateKey).toString('base64');
  writeFileSync(path.join(path.dirname(archive),'portable-release.json'), JSON.stringify({ version,size,sha256,signature },null,2)+'\n');
}
