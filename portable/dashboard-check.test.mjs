import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { dashboardFiles, verifyDashboard } from './dashboard-check.mjs';

test('a trial requires the packaged dashboard and its entry assets to be served intact', async () => {
  const app = await mkdtemp(path.join(tmpdir(), 'tcg-ui-check-'));
  const dist = path.join(app, 'apps/web/dist');
  const html = '<script src="/assets/main.js"></script><div id="root"></div>';
  let script = 'loaded';
  const server = createServer((req, res) => res.end(req.url === '/' ? html : script));
  try {
    await mkdir(path.join(dist, 'assets'), { recursive: true });
    await writeFile(path.join(dist, 'index.html'), html);
    await assert.rejects(dashboardFiles(app), { code: 'ENOENT' });
    await writeFile(path.join(dist, 'assets/main.js'), script);
    const files = await dashboardFiles(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    await verifyDashboard(server.address().port, files);
    script = html;
    await assert.rejects(verifyDashboard(server.address().port, files), /Dashboard startup failed/);
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await rm(app, { recursive: true, force: true });
  }
});
