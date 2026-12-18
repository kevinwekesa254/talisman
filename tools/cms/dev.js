#!/usr/bin/env node
/* Local preview with the admin.

     npm run dev
     → site:  http://localhost:8788
     → admin: http://localhost:8788/admin/

   On this computer the admin saves pages and pictures straight into this
   folder, and keeps bookings, customers and team accounts in .data/.
   Nothing goes live until it is committed and pushed. */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { build } = require('./build');
const { ROOT } = require('./lib');
const api = require('../../server/api');

const PORT = Number(process.env.PORT || 8788);
const DIST = path.join(ROOT, 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.pdf': 'application/pdf', '.xml': 'application/xml', '.txt': 'text/plain', '.ico': 'image/x-icon', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };

function safeBuild() { try { build(); } catch (e) { console.error('Build failed:', e.message); } }
safeBuild();

// The same response headers as the live site (vercel.json), so security rules can be tried here first.
const HEADER_RULES = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).headers
  .map(r => ({ re: new RegExp('^' + r.source + '$'), headers: r.headers }));
function vercelHeaders(res, p) {
  for (const r of HEADER_RULES) if (r.re.test(p)) for (const h of r.headers) {
    if (h.key === 'Strict-Transport-Security' || /upgrade-insecure/.test(h.value) && h.key === 'Content-Security-Policy') {
      if (h.key === 'Content-Security-Policy') res.setHeader(h.key, h.value.replace(/;\s*upgrade-insecure-requests/, ''));
      continue; // https only on the live site
    }
    if (h.key === 'Cache-Control' && /immutable|max-age/.test(h.value)) continue;
    res.setHeader(h.key, h.value);
  }
}

http.createServer((req, res) => {
  const p0 = req.url.split('?')[0];
  vercelHeaders(res, p0);
  if (p0 === '/api/admin') return api.handleAdmin(req, res);
  if (p0 === '/api/book') return api.handleBook(req, res);
  if (p0 === '/api/eatapp') return require('../../server/eatapp').handleEatApp(req, res);
  let p = decodeURIComponent(p0);
  if (p.endsWith('/')) p += 'index.html';
  let file = path.join(DIST, p);
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) { res.writeHead(301, { Location: p + '/' }); return res.end(); }
  // Videos are sent in pieces (Range requests), so they can be skipped through.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && fs.existsSync(file) && /\.(mp4|webm|mov)$/i.test(file)) {
    const size = fs.statSync(file).size;
    const start = range[1] ? +range[1] : Math.max(0, size - +range[2]);
    const end = range[1] && range[2] ? Math.min(+range[2], size - 1) : size - 1;
    if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + size }); return res.end(); }
    res.writeHead(206, { 'Content-Type': TYPES[path.extname(file).toLowerCase()], 'Content-Range': 'bytes ' + start + '-' + end + '/' + size, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'no-store' });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': TYPES['.html'] }); return res.end(fs.readFileSync(path.join(DIST, '404.html'))); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
}).listen(PORT, () => {
  console.log('\n  Site:  http://localhost:' + PORT + '\n  Admin: http://localhost:' + PORT + '/admin/\n');
});

// Rebuild when content, templates or assets change.
let timer = null;
fs.watch(ROOT, { recursive: true }, (ev, name) => {
  if (!name || /^(dist|node_modules|\.git|\.data|server|api|Talisman Website Images)(\/|$)/.test(name) || /\.DS_Store$/.test(name)) return;
  clearTimeout(timer);
  timer = setTimeout(() => { console.log('Changed: ' + name); safeBuild(); }, 250);
});
