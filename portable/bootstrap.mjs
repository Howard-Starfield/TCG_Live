import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, constants, readFile, rename, unlink } from 'node:fs/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);

// The versioned copy is delivered inside the signature-verified application directory.
// Windows may lock the desktop entry point. Keep it usable and retry on the next healthy launch.
export async function refreshBootstrap(root, app) {
  const candidate = path.join(app, 'portable', 'Bootstrap.exe');
  const target = path.join(root, 'TCG Live.exe');
  const temp = path.join(root, '.launcher-' + randomUUID() + '.exe');
  try {
    const next = await readFile(candidate);
    const old = await readFile(target).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (old?.equals(next)) return 'current';
    await copyFile(candidate, temp, constants.COPYFILE_EXCL);
    await exec(temp, ['--self-check'], { windowsHide: true, timeout: 5000 });
    await rename(temp, target);
    return 'updated';
  } catch {
    return 'deferred';
  } finally { await unlink(temp).catch(() => {}); }
}
