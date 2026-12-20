#!/usr/bin/env node
/* One-time copy of the admin's data from Vercel's Redis (Upstash) into the
   Bluehost MySQL database: team accounts, bookings, customers, activity,
   drafts and Eat App guests. Rate-limit counters are left behind.

   On the server (after the first deploy):

     cd ~/talisman-app
     KV_REST_API_URL=https://... KV_REST_API_TOKEN=... .node/bin/node hosting/bluehost/import-upstash.js

   Both values are in Vercel → talisman-karen → Settings → Environment
   Variables. Add --dry to only count what would be copied. Records that are
   already in MySQL with the same id are overwritten with the Redis copy.

   Team members' two-step sign-in secrets are encrypted with SESSION_SECRET,
   so talisman-config.json must have the same SESSION_SECRET as Vercel. */

const fs = require('fs');
const os = require('os');
const path = require('path');

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const DRY = process.argv.includes('--dry');
if (!URL_ || !TOKEN) { console.error('Set KV_REST_API_URL and KV_REST_API_TOKEN (from Vercel).'); process.exit(1); }

// Read MySQL details from the server config, but never the Redis ones from there.
const file = process.env.TALISMAN_CONFIG || path.join(os.homedir(), 'talisman-config.json');
const cfg = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
for (const [k, v] of Object.entries(cfg)) if (/^MYSQL_/.test(k) && process.env[k] === undefined) process.env[k] = String(v);
const redisEnv = ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'];
redisEnv.forEach(k => delete process.env[k]);   // so the store below uses MySQL
process.env.TALISMAN_HOSTED = '1';
const store = require('../../server/store');
if (!store.MYSQL) { console.error('MySQL is not set up in ' + file + '.'); process.exit(1); }

async function cmd(args) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Redis: ' + (j.error || r.status));
  return j.result;
}

(async () => {
  await store.migrate();
  // Every key the admin made: talisman:<collection>
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await cmd(['SCAN', cursor, 'MATCH', 'talisman:*', 'COUNT', '200']);
    cursor = String(next); keys.push(...batch);
  } while (cursor !== '0');
  let total = 0;
  for (const key of keys.sort()) {
    const coll = key.slice('talisman:'.length);
    if (coll.startsWith('rl:')) continue;
    if ((await cmd(['TYPE', key])) !== 'hash') continue;
    const flat = await cmd(['HGETALL', key]) || [];
    let n = 0;
    for (let i = 0; i < flat.length; i += 2) {
      let v; try { v = JSON.parse(flat[i + 1]); } catch (e) { continue; }
      if (!DRY) await store.set(coll, flat[i], v);
      n++;
    }
    total += n;
    console.log((DRY ? 'Would copy ' : 'Copied ') + n + ' from ' + coll);
  }
  console.log((DRY ? 'Would copy ' : 'Copied ') + total + ' records in all.');
})().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => store.end());
