import path from 'node:path';
import { readFile } from 'node:fs/promises';

// Catch missing entry assets before a trial can open or migrate the database.
export async function dashboardFiles(app) {
  const dist = path.join(app, 'apps/web/dist');
  const html = await readFile(path.join(dist, 'index.html'), 'utf8');
  const urls = [...new Set(Array.from(html.matchAll(/(?:src|href)="(\/assets\/[\w.-]+\.(?:js|css))"/g), match => match[1]))];
  if (!html.includes('id="root"') || !urls.some(url => url.endsWith('.js'))) throw new Error('Incomplete dashboard.');
  return Promise.all(['/', ...urls].map(async url => ({
    url, bytes: await readFile(path.join(dist, url === '/' ? 'index.html' : url.slice(1)))
  })));
}

export async function verifyDashboard(port, files) {
  for (const { url, bytes } of files) {
    const response = await fetch('http://127.0.0.1:' + port + url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok || !Buffer.from(await response.arrayBuffer()).equals(bytes)) throw new Error('Dashboard startup failed.');
  }
}
