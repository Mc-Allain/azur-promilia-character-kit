// Local server: serves /public and the JSON API (same API code that runs on Vercel).
// Run with `npm start` (loads .env if present).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { handle } = require('./lib/api');
const db = require('./lib/db');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

db.init()
  .then(() => {
    http
      .createServer((req, res) => {
        const { pathname } = new URL(req.url, 'http://localhost');
        if (pathname === '/api' || pathname.startsWith('/api/')) return handle(req, res, pathname);
        serveStatic(req, res, pathname);
      })
      .listen(PORT, HOST, () => {
        console.log(`Character Kit running at http://localhost:${PORT}`);
        const u = new URL(process.env.DATABASE_URL);
        console.log(`Database: PostgreSQL ${u.hostname}:${u.port || 5432}${u.pathname}`);
      });
  })
  .catch((e) => {
    console.error('Failed to open the database:', e);
    process.exit(1);
  });
