import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHandler } from './api/summarize.js';
const assets = {
  '/manrope-cyrillic-wght-normal.woff2': ['manrope-cyrillic-wght-normal.woff2', 'font/woff2'],
  '/manrope-latin-wght-normal.woff2': ['manrope-latin-wght-normal.woff2', 'font/woff2'],
  '/Manrope-LICENSE.txt': ['Manrope-LICENSE.txt', 'text/plain'],
  '/': ['index.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
  '/examples.html': ['examples.html', 'text/html'],
  '/examples.js': ['examples.js', 'application/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'application/javascript'],
  '/config.js': ['config.js', 'application/javascript'],
  '/notes.svg': ['notes.svg', 'image/svg+xml'],
  '/mark.svg': ['mark.svg', 'image/svg+xml'],
};
export function makeServer(handler = createHandler()) {
  return createServer(async (req, res) => {
    const path = req.url.split('?', 1)[0];
    if (path === '/api/summarize') return handler(req, res);
    const asset = Object.hasOwn(assets, path) && assets[path];
    if (!asset || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404);
      return res.end();
    }
    try {
      const file = await readFile(new URL('./public/' + asset[0], import.meta.url));
      res.writeHead(200, {
        'Content-Type': asset[1] + '; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : file);
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
}
if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000);
  makeServer().listen(port, '127.0.0.1', () => console.log('MeetBrief: http://localhost:' + port));
}
