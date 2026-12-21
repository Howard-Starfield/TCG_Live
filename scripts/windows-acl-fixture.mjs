// Test helper: makes a folder other Windows accounts can read, like C:\TCG, and lists who can open a file.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const onWindows = process.platform === 'win32';

export function icacls(...args) {
  const result = spawnSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'), args,
    { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error('icacls failed in a test fixture.');
}

/** Everything created in the folder afterwards inherits access for every signed-in Windows account. */
export const shareFolder = folder => icacls(folder, '/grant', '*S-1-5-11:(OI)(CI)M', '/q');

/** Only another account may open the file, as on a disk that was protected on a different PC. */
export const giveToAnotherAccount = file => icacls(file, '/inheritance:r', '/grant:r', '*S-1-5-19:F', '/q');

/** True when every signed-in Windows account can open the file. */
export function sharedWithEveryone(file) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'tcg-acl-test-'));
  try {
    icacls(file, '/save', path.join(folder, 'acl'), '/q');
    return readFileSync(path.join(folder, 'acl'), 'utf16le').includes(';;;AU)');
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
