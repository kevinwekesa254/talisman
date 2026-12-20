#!/usr/bin/env node
/* Checks the live site end to end. Read-only: it changes nothing.

     node hosting/bluehost/smoke-test.js [site] [ip]

   site  default https://www.thetalismanrestaurant.com
   ip    optional: send every request to this server (e.g. 50.87.175.206)
         instead of where DNS points, to test Bluehost before or during a
         DNS change.

   Prints one line per check and a summary; exits 1 if anything failed. */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const dns = require('dns');

const SITE = (process.argv[2] || 'https://www.thetalismanrestaurant.com').replace(/\/$/, '');
const IP = process.argv[3] || '';
const HOST = new URL(SITE).host;
const ROOT = path.resolve(__dirname, '..', '..');
let pass = 0, fail = 0;
const failures = [];

function req(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const h = Object.assign({ 'User-Agent': 'Mozilla/5.0 (talisman-smoke-test)' }, headers);
    if (body != null) h['Content-Length'] = Buffer.byteLength(body);   // Bluehost's firewall refuses chunked bodies
    const opts = { method, headers: h, servername: u.hostname };
    if (IP) opts.lookup = (h, o, cb) => (o && o.all) ? cb(null, [{ address: IP, family: 4 }]) : cb(null, IP, 4);
    const r = lib.request(u, opts, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', e => resolve({ status: 0, headers: {}, body: Buffer.from(''), error: e.message }));
    r.setTimeout(30000, () => r.destroy(new Error('timeout')));
    if (body) r.write(body);
    r.end();
  });
}
function check(ok, label, detail) {
  if (ok) pass++; else { fail++; failures.push(label + (detail ? ' — ' + detail : '')); }
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail && !ok ? ' — ' + detail : ''));
}

(async () => {
  console.log('Testing ' + SITE + (IP ? ' via ' + IP : ' (real DNS)') + '\n');

  // 1. Pages from the sitemap
  const sm = await req(SITE + '/sitemap.xml');
  check(sm.status === 200, 'sitemap.xml', 'status ' + sm.status);
  const pages = [...String(sm.body).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]).pathname);
  const assets = new Set();
  for (const p of pages.length ? pages : ['/']) {
    const r = await req(SITE + p);
    const html = String(r.body);
    check(r.status === 200 && /<title>[^<]+<\/title>/.test(html), 'page ' + p, 'status ' + r.status);
    for (const m of html.matchAll(/(?:src|href|data-src|poster)="(\/(?:assets|admin)\/[^"#?]+)/g)) assets.add(m[1]);
    for (const m of html.matchAll(/url\(['"]?(\/assets\/[^'")?#]+)/g)) assets.add(m[1]);
  }

  // 2. Every file the pages use
  for (const a of [...assets].sort()) {
    const r = await req(SITE + encodeURI(decodeURI(a)), { method: 'HEAD' });
    check(r.status === 200, 'file ' + a, 'status ' + r.status);
    if (/\.pdf$/i.test(a)) check(/application\/pdf/.test(r.headers['content-type'] || ''), 'pdf type ' + a, r.headers['content-type']);
  }

  // 3. Old addresses
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  for (const rd of vercel.redirects || []) {
    const src = rd.source.replace(/:[a-z]+\*/gi, 'x').replace(/:[a-z]+/gi, 'x').replace('(\\d{4})/(.*)', '2019/05/x').replace(/\(\/\.\*\)\?/, '');
    const r = await req(SITE + src);
    const loc = r.headers.location || '';
    check([301, 302, 307, 308].includes(r.status) && (loc === rd.destination || loc.endsWith(rd.destination)), 'redirect ' + src + ' -> ' + rd.destination, r.status + ' ' + loc);
  }

  // 4. Security headers
  const home = await req(SITE + '/');
  for (const h of ['content-security-policy', 'strict-transport-security', 'x-content-type-options', 'referrer-policy', 'permissions-policy'])
    check(!!home.headers[h], 'header ' + h + ' on /', 'missing');
  const adm = await req(SITE + '/admin/');
  check(adm.status === 200, 'admin page', 'status ' + adm.status);
  check(/frame-ancestors 'none'/.test(adm.headers['content-security-policy'] || '') || adm.headers['x-frame-options'], 'admin cannot be framed', adm.headers['content-security-policy']);

  // 5. Things that must not be served
  for (const p of ['/api/.user.ini', '/api/_lib.php', '/error_log', '/.htaccess', '/.talisman-deployed', '/site_backup/', '/api/run.php.bak', '/.well-known/../.htaccess']) {
    const r = await req(SITE + p);
    check([403, 404, 406].includes(r.status), 'blocked ' + p, 'status ' + r.status);
  }
  const nf = await req(SITE + '/this-page-does-not-exist');
  check(nf.status === 404 && /<html/i.test(String(nf.body)), '404 page', 'status ' + nf.status);

  // 6. Main address and HTTPS
  const apexHost = HOST.replace(/^www\./, '');
  const a1 = await req('http://' + apexHost + '/menu.html');
  check([301, 308].includes(a1.status) && (a1.headers.location || '').startsWith('https://'), 'http -> https', a1.status + ' ' + a1.headers.location);
  const a2 = await req('https://' + apexHost + '/menu.html');
  check([301, 308].includes(a2.status) && (a2.headers.location || '') === SITE + '/menu.html', apexHost + ' -> ' + HOST, a2.status + ' ' + a2.headers.location);

  // 7. Server code
  const me = await req(SITE + '/api/admin?a=me');
  let j = {}; try { j = JSON.parse(me.body); } catch (e) {}
  check(me.status === 200 && j.setup, 'admin API answers', 'status ' + me.status);
  check(j.setup && j.setup.database_live, 'admin database connected', JSON.stringify(j.setup));
  check(j.setup && j.setup.files_live, 'admin publishing connected');
  check(j.setup && j.setup.secret, 'admin sign-in key set');
  check(j.setup && j.setup.needsOwner === false, 'admin accounts present');
  const xs = await req(SITE + '/api/admin?a=login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' });
  check(xs.status === 403, 'cross-site sign-in blocked', 'status ' + xs.status);
  const bad = await req(SITE + '/api/admin?a=login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SITE }, body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong-password-123' }) });
  check(bad.status === 401, 'wrong password refused', 'status ' + bad.status);
  const vu = await req(SITE + '/api/video-upload?t=bad.sig', { method: 'PUT', headers: { Origin: SITE }, body: 'x' });
  check(vu.status === 403, 'video upload needs a pass', 'status ' + vu.status);
  const ea = await req(SITE + '/api/eatapp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  check([401, 403, 503].includes(ea.status), 'Eat App webhook refuses unsigned calls', 'status ' + ea.status);

  // 8. Caching
  const img = [...assets].find(a => /\/assets\/img\//.test(a));
  if (img) { const r = await req(SITE + encodeURI(decodeURI(img)), { method: 'HEAD' }); check(/immutable/.test(r.headers['cache-control'] || ''), 'images cached for a year', r.headers['cache-control']); }

  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (fail ? ':\n  - ' + failures.join('\n  - ') : ''));
  process.exitCode = fail ? 1 : 0;
})();
