/* Where the admin keeps bookings, customers, users and drafts.

   Three places, picked by what is set up:
   - Bluehost: a MySQL database (MYSQL_DATABASE, MYSQL_USER, MYSQL_PASSWORD,
     MYSQL_HOST in the server's talisman-config.json). See hosting/bluehost/.
   - Vercel: a Redis database added to the project (Storage tab), which sets
     KV_REST_API_URL and KV_REST_API_TOKEN.
   - On this computer, without either, everything is kept in .data/ (git
     ignores it).

   Each collection is a set of id -> JSON record. */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, '.data');
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const MYSQL = !!(process.env.MYSQL_DATABASE && process.env.MYSQL_USER);
const REDIS = !MYSQL && !!(URL_ && TOKEN);
const REMOTE = MYSQL || REDIS;
// Hosted (Vercel or Bluehost) as opposed to the preview on this computer.
const HOSTED = !!(process.env.VERCEL || process.env.TALISMAN_HOSTED);
const LOCAL = !HOSTED;
const READY = REMOTE || LOCAL;
const PREFIX = 'talisman:';
const TABLE = (process.env.MYSQL_TABLE_PREFIX || 'talisman_').replace(/[^a-z0-9_]/gi, '');

/* ---- Redis (Vercel) ---- */
async function cmd(args) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Database error: ' + (j.error || r.status));
  return j.result;
}

/* ---- MySQL (Bluehost) ---- */
let pool = null;
function db() {
  if (!pool) {
    pool = require('mysql2/promise').createPool({
      host: process.env.MYSQL_HOST || 'localhost', port: Number(process.env.MYSQL_PORT || 3306),
      user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE,
      charset: 'utf8mb4', connectionLimit: 3, supportBigNumbers: true
    });
  }
  return pool;
}
async function q(sql, params) {
  try { const [rows] = await db().query(sql, params); return rows; }
  catch (e) { console.error(e); throw new Error('Database error: ' + (e.code || e.message)); }
}
// Creates the two tables if they are not there yet (safe to run on every deploy).
async function migrate() {
  if (!MYSQL) throw new Error('MySQL is not configured.');
  await q('CREATE TABLE IF NOT EXISTS `' + TABLE + 'kv` (coll VARCHAR(40) NOT NULL, id VARCHAR(191) NOT NULL, value LONGTEXT NOT NULL, updated TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (coll, id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin');
  await q('CREATE TABLE IF NOT EXISTS `' + TABLE + 'rl` (k VARCHAR(191) NOT NULL, n INT NOT NULL, expires BIGINT NOT NULL, PRIMARY KEY (k), KEY expires (expires)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin');
}
async function end() { if (pool) { const p = pool; pool = null; await p.end().catch(() => {}); } }
const KV = () => '`' + TABLE + 'kv`';
const RL = () => '`' + TABLE + 'rl`';

function notReady() { const e = new Error('The database is not connected yet.'); e.status = 503; throw e; }

/* ---- local files ---- */
function file(name) { return path.join(DATA, name.replace(/[^a-z0-9_-]/gi, '') + '.json'); }
function readLocal(name) { try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch (e) { return {}; } }
function writeLocal(name, obj) { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(file(name), JSON.stringify(obj, null, 1)); }

async function all(name) {
  if (MYSQL) {
    const out = {};
    for (const r of await q('SELECT id, value FROM ' + KV() + ' WHERE coll = ?', [name])) { try { out[r.id] = JSON.parse(r.value); } catch (e) {} }
    return out;
  }
  if (REDIS) {
    const flat = await cmd(['HGETALL', PREFIX + name]) || [];
    const out = {};
    for (let i = 0; i < flat.length; i += 2) { try { out[flat[i]] = JSON.parse(flat[i + 1]); } catch (e) {} }
    return out;
  }
  if (!LOCAL) notReady();
  return readLocal(name);
}
async function get(name, id) {
  if (MYSQL) { const r = await q('SELECT value FROM ' + KV() + ' WHERE coll = ? AND id = ?', [name, String(id)]); return r.length ? JSON.parse(r[0].value) : null; }
  if (REDIS) { const v = await cmd(['HGET', PREFIX + name, id]); return v ? JSON.parse(v) : null; }
  if (!LOCAL) notReady();
  return readLocal(name)[id] || null;
}
async function set(name, id, value) {
  if (MYSQL) return q('INSERT INTO ' + KV() + ' (coll, id, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [name, String(id), JSON.stringify(value)]);
  if (REDIS) return cmd(['HSET', PREFIX + name, id, JSON.stringify(value)]);
  if (!LOCAL) notReady();
  const o = readLocal(name); o[id] = value; writeLocal(name, o);
}
async function del(name, id) {
  if (MYSQL) return q('DELETE FROM ' + KV() + ' WHERE coll = ? AND id = ?', [name, String(id)]);
  if (REDIS) return cmd(['HDEL', PREFIX + name, id]);
  if (!LOCAL) notReady();
  const o = readLocal(name); delete o[id]; writeLocal(name, o);
}
async function clear(name) {
  if (MYSQL) return q('DELETE FROM ' + KV() + ' WHERE coll = ?', [name]);
  if (REDIS) return cmd(['DEL', PREFIX + name]);
  writeLocal(name, {});
}
// Counter that resets after `ttl` seconds (rate limits).
async function hit(key, ttl) {
  if (MYSQL) {
    const t = Date.now();
    // One atomic statement: start at 1 if new or expired, otherwise add 1.
    // LAST_INSERT_ID(x) hands the new count back to us.
    const r = await q('INSERT INTO ' + RL() + ' (k, n, expires) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE n = LAST_INSERT_ID(IF(expires < ?, 1, n + 1)), expires = IF(expires < ?, ?, expires)',
      [String(key).slice(0, 191), t + ttl * 1000, t, t, t + ttl * 1000]);
    if (Math.random() < 0.02) q('DELETE FROM ' + RL() + ' WHERE expires < ?', [t]).catch(() => {});
    return r.insertId || 1;   // 0 on a fresh insert
  }
  if (!REDIS) return 1;
  const n = await cmd(['INCR', PREFIX + 'rl:' + key]);
  if (n === 1) await cmd(['EXPIRE', PREFIX + 'rl:' + key, String(ttl)]);
  return n;
}

// A secret for signing sign-in cookies.
let localSecret = null;
function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (!LOCAL) return null;
  if (localSecret) return localSecret;
  const p = path.join(DATA, 'secret');
  try { localSecret = fs.readFileSync(p, 'utf8'); } catch (e) {
    localSecret = require('crypto').randomBytes(32).toString('hex');
    fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(p, localSecret);
  }
  return localSecret;
}

function id(prefix) { return (prefix || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

module.exports = { all, get, set, del, clear, hit, secret, id, migrate, end, REMOTE, MYSQL, REDIS, LOCAL, HOSTED, READY, ROOT, DATA };
