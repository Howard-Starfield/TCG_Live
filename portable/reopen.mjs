import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownedRecord, probeOwned, openDefaultBrowser } from '../scripts/guided-launch.mjs';

const root = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
for (let attempt = 0; attempt < 60; attempt++) {
  const record = await readFile(path.join(root,'data/guided-instance.json'),'utf8').then(JSON.parse).catch(() => null);
  if (record && ownedRecord(record, root, record.port)) {
    const found = await probeOwned(record);
    if (found) {
      if (!found.present) openDefaultBrowser(found.loginUrl);
      break;
    }
  }
  await new Promise(resolve => setTimeout(resolve,500));
}
