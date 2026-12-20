#!/usr/bin/env node
/* Runs one request through the site's Node server code on Bluehost.

   Bluehost's shared hosting runs PHP, not a Node server, so
   public/api/run.php starts this script once per request:

     stdin:  one line of JSON { handler, method, url, headers, ip, webroot }, then the raw request body
     stdout: one line of JSON { status, headers }, then the raw response body

   The handlers are exactly the ones Vercel runs (server/api.js and
   server/eatapp.js); only where data and videos are kept differs, and that is
   set by ~/talisman-config.json (see talisman-config.example.json). */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { Readable } = require('stream');

const APP = path.resolve(__dirname, '..', '..');

function loadConfig() {
  const file = process.env.TALISMAN_CONFIG || path.join(os.homedir(), 'talisman-config.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw new Error('talisman-config.json could not be read: ' + e.message); }
  for (const [k, v] of Object.entries(cfg)) if (v !== '' && v != null && process.env[k] === undefined) process.env[k] = String(v);
  process.env.TALISMAN_HOSTED = '1';
}

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on('data', c => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks)));
    process.stdin.on('error', reject);
  });
}

// Keep track of web requests the handlers start without waiting for them
// (the booking email), so the process does not end before they finish.
const pending = new Set();
const realFetch = global.fetch;
global.fetch = (...args) => {
  const p = realFetch(...args);
  const tracked = p.then(() => {}, () => {});
  pending.add(tracked); tracked.finally(() => pending.delete(tracked));
  return p;
};

async function main() {
  const input = await readStdin();
  const nl = input.indexOf(10);
  if (nl < 0) throw new Error('No request.');
  const meta = JSON.parse(input.slice(0, nl).toString('utf8'));
  const body = input.slice(nl + 1);

  loadConfig();
  if (meta.webroot && !process.env.VIDEO_DIR) process.env.VIDEO_DIR = path.join(meta.webroot, 'assets', 'video');
  if (process.env.VIDEO_DIR) fs.mkdirSync(process.env.VIDEO_DIR, { recursive: true });

  const req = Readable.from(body.length ? [body] : []);
  req.method = meta.method;
  req.url = meta.url;
  req.headers = meta.headers || {};
  req.socket = { remoteAddress: meta.ip };

  const res = await new Promise((resolve, reject) => {
    const r = { statusCode: 200, _h: {}, headersSent: false,
      setHeader(k, v) { this._h[k.toLowerCase()] = v; },
      getHeader(k) { return this._h[k.toLowerCase()]; },
      removeHeader(k) { delete this._h[k.toLowerCase()]; },
      writeHead(code, h) { this.statusCode = code; for (const k in h || {}) this.setHeader(k, h[k]); return this; },
      _chunks: [],
      write(c) { this._chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; },
      end(c) { if (c != null) this.write(c); this.headersSent = true; resolve(this); } };
    let handler;
    if (meta.handler === 'admin') handler = require(path.join(APP, 'server/api')).handleAdmin;
    else if (meta.handler === 'book') handler = require(path.join(APP, 'server/api')).handleBook;
    else if (meta.handler === 'eatapp') handler = require(path.join(APP, 'server/eatapp')).handleEatApp;
    else { r.statusCode = 404; return r.end(JSON.stringify({ error: 'Unknown request.' })); }
    Promise.resolve(handler(req, r)).catch(reject);
  });

  // Let background work (the booking email) finish, for up to 10 seconds.
  await Promise.race([Promise.allSettled([...pending]), new Promise(r => setTimeout(r, 10000))]);

  const out = Buffer.concat(res._chunks);
  process.stdout.write(JSON.stringify({ status: res.statusCode, headers: res._h }) + '\n');
  process.stdout.write(out);
}

main()
  .catch(e => {
    console.error(e && e.stack || e);
    process.stdout.write(JSON.stringify({ status: 500, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }) + '\n' + JSON.stringify({ error: 'Something went wrong on our side. Please try again.' }));
  })
  .finally(async () => {
    try { await require(path.join(APP, 'server/store')).end(); } catch (e) {}
    process.stdout.end(() => process.exit(0));
  });
