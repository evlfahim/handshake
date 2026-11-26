import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public', import.meta.url));
const dist = fileURLToPath(new URL('../dist', import.meta.url));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };

createServer(async (req, res) => {
  try {
    const urlPath = req.url === '/' ? 'index.html' : req.url.split('?')[0];
    let p = normalize(join(root, urlPath));
    if (!p.startsWith(root)) { res.writeHead(403); res.end(); return; }
    let body;
    try {
      body = await readFile(p);
    } catch {
      // fall back to dist/ (compiled app.js)
      p = normalize(join(dist, urlPath.replace(/^\.\//, '')));
      if (!p.startsWith(dist)) { res.writeHead(403); res.end(); return; }
      body = await readFile(p);
    }
    res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}).listen(8080, () => console.log('phone PWA dev server on http://localhost:8080'));
