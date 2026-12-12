// Serves the built app (dist/) on 127.0.0.1 for the screen tests, as a TV
// runs it: every path that isn't a file of the bundle is the app's
// index.html, so the app's own router takes it. The bundle's assets are
// referenced relatively (vite.config.ts, base ''), so an asset asked for
// under a deeper path is served by its name in dist/assets.
//
// Under /harness/ it serves the templates' harness (dist-harness/, built by
// `npm run build:harness`) in the same way.
//
// It answers nothing of chino-api or portal-api: each test answers those
// itself, from tests/fixtures (fakeServer.ts), so that no request leaves the
// test. Usage: node tests/fixtures/serve.mjs [port]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const DIST = join(import.meta.dirname, '..', '..', 'dist');
const HARNESS = join(import.meta.dirname, '..', '..', 'dist-harness');
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 4173);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

async function file(dir, path) {
  const safe = normalize(path).replace(/^(\.\.[/\\])+/, '');
  const body = await readFile(join(dir, safe));
  return { body, type: TYPES[extname(safe)] ?? 'application/octet-stream' };
}

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://test').pathname);
  const dir = path === '/harness' || path.startsWith('/harness/') ? HARNESS : DIST;
  const asset = path.lastIndexOf('/assets/');
  try {
    const { body, type } = asset >= 0 ? await file(dir, path.slice(asset + 1)) : await file(dir, 'index.html');
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`serving dist on http://127.0.0.1:${PORT}`);
});
