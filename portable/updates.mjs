import path from 'node:path';
import { createHash, randomUUID, verify } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';

export const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const releases = 'https://github.com/Howard-Starfield/TCG_Live/releases';
const latest = 'https://api.github.com/repos/Howard-Starfield/TCG_Live/releases/latest';
const exec = promisify(execFile);
const assetName = version => 'TCG-Live-' + version + '-Windows-x64.zip';
export function newer(a, b) {
  if (!versionPattern.test(a) || !versionPattern.test(b)) return false;
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  const index = left.findIndex((v, i) => v !== right[i]);
  return index >= 0 && left[index] > right[index];
}

export function createUpdates({ root, current, publicKey, fetchImpl = fetch }) {
  let offer = null, state = 'idle', checking = false, generation = 0;
  const status = () => ({ current, version: offer?.version ?? null, state });
  const fetchOk = async (url, timeout = 10000) => {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw new Error('Release asset unavailable.');
    return response;
  };
  async function check() {
    if (checking || state === 'installing' || state === 'installed') return;
    checking = true;
    const before = generation;
    try {
      const release = await (await fetchOk(latest)).json();
      const version = String(release.tag_name).replace(/^v/, '');
      if (release.draft || release.prerelease || release.tag_name !== 'v' + version || !newer(version, current)) return;
      const url = releases + '/download/v' + version + '/';
      const signed = await (await fetchOk(url + 'portable-release.json')).json();
      const { size, sha256, signature } = signed;
      if (signed.version !== version || !Number.isSafeInteger(size) || size <= 0 || size > 1024 ** 3 ||
          !/^[0-9a-f]{64}$/.test(sha256) || typeof signature !== 'string' ||
          !verify(null, Buffer.from([version, size, sha256].join('\n')), publicKey, Buffer.from(signature, 'base64'))) return;
      if (generation !== before) return;
      offer = { version, size, sha256, url: url + assetName(version) };
      state = 'available';
    } catch { /* Offline or missing release: leave the running app available. */ }
    finally { checking = false; }
  }
  async function install(version) {
    if (!offer || offer.version !== version || !['available', 'failed'].includes(state)) throw new Error('Unavailable.');
    generation++;
    state = 'installing';
    const selected = offer;
    let stage;
    try {
      stage = await mkdtemp(path.join(root, 'versions', '.update-'));
      const zip = path.join(stage, 'release.zip');
      const response = await fetchOk(selected.url, 600000);
      let size = 0;
      const hash = createHash('sha256');
      async function* checked() {
        for await (const chunk of response.body) {
          size += chunk.length;
          if (size > selected.size) throw new Error('Size mismatch.');
          hash.update(chunk);
          yield chunk;
        }
      }
      await pipeline(checked(), createWriteStream(zip, { flags: 'wx' }));
      if (size !== selected.size || hash.digest('hex') !== selected.sha256) throw new Error('Invalid download.');
      // Only the verified version directory is extracted. Credentials and databases live outside versions/.
      const member = 'versions/' + version;
      const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe');
      await exec(tar, ['-xf', zip, '-C', stage, member], { windowsHide: true });
      if ((await readFile(path.join(stage, member, 'version.txt'), 'utf8')).trim() !== version)
        throw new Error('Version mismatch.');
      await exec(path.join(stage, member, 'portable', 'Host.exe'), ['--self-check'], { windowsHide: true, timeout: 10000 });
      const target = path.join(root, member);
      // A crash after promoting the folder may leave it here. Reuse only our verified archive marker.
      const marker = '.verified-archive';
      await writeFile(path.join(stage, member, marker), selected.sha256);
      try { await rename(path.join(stage, member), target); }
      catch (error) {
        if (await readFile(path.join(target, marker), 'utf8').catch(() => '') !== selected.sha256) throw error;
      }
      const pointer = path.join(stage, randomUUID());
      await writeFile(pointer, version + '\n');
      await rename(pointer, path.join(root, 'next.txt'));
      state = 'installed';
    } catch { state = 'failed'; throw new Error('Update failed. The current version is still available.'); }
    finally { if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {}); }
  }
  return { status, check, install };
}
