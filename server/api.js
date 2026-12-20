/* The admin's server side: sign-in, bookings, customers, website
   content and team. One handler for every /api/admin call (?a=<action>),
   plus the public booking form (/api/book).

   Runs as Vercel functions (api/*.js) and inside `npm run dev`. */

const crypto = require('crypto');
const path = require('path');
const store = require('./store');
const files = require('./files');
const messages = require('./messages');
const twofa = require('./twofa');

/* Videos are too big for the site's own files, so they are kept apart.
   - Bluehost: in a folder on the server (VIDEO_DIR, the site's assets/video/,
     which deploys leave alone). The browser sends the file to
     /api/video-upload with a short-lived signed pass from routes.videotoken.
   - Vercel: in the video store (Vercel → Storage → Blob), sent straight from
     the browser. A store connected the current way sets BLOB_STORE_ID and the
     server signs in with the deployment's own identity (OIDC); an older store
     sets BLOB_READ_WRITE_TOKEN instead.
   - On this computer, without either, videos are saved in assets/video/. */
const VIDEO_TOKEN = process.env.BLOB_READ_WRITE_TOKEN;
const VIDEO_STORE = process.env.BLOB_STORE_ID;
const VIDEO_DIR = process.env.VIDEO_DIR || '';
const VIDEO_BLOB = !VIDEO_DIR && !!(VIDEO_TOKEN || VIDEO_STORE);
const VIDEO_ON = !!VIDEO_DIR || VIDEO_BLOB;
function blobAuth(req) {
  if (VIDEO_TOKEN) return { token: VIDEO_TOKEN };
  const oidc = (req && req.headers['x-vercel-oidc-token']) || process.env.VERCEL_OIDC_TOKEN;
  if (!oidc) fail(503, 'The video store could not be reached. Please try again in a minute.');
  return { oidcToken: oidc, storeId: VIDEO_STORE };
}
const VIDEO_MAX = 200 * 1024 * 1024;
const VIDEO_TYPES = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
const VIDEO_URL = /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/videos\/[a-z0-9._-]+\.(mp4|webm|mov)$/i;
const SERVER_VIDEO = /^\/?assets\/video\/([a-z0-9][a-z0-9._-]*\.(mp4|webm|mov))$/i;
const blob = () => require('@vercel/blob');
const slugName = n => path.basename(String(n || '')).toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
// A video saved in the server's video folder (Bluehost), by its site path.
function serverVideoFile(p) {
  const m = VIDEO_DIR && SERVER_VIDEO.exec(String(p || ''));
  if (!m) return null;
  const full = path.join(VIDEO_DIR, m[1]);
  return require('fs').existsSync(full) ? full : null;
}
async function listVideos(req) {
  try {
    if (VIDEO_DIR) {
      const fs = require('fs');
      const out = fs.readdirSync(VIDEO_DIR).filter(n => /^[a-z0-9][a-z0-9._-]*\.(mp4|webm|mov)$/i.test(n)).map(n => {
        const st = fs.statSync(path.join(VIDEO_DIR, n));
        return { name: n, path: '/assets/video/' + n, size: st.size, modified: st.mtimeMs, video: true };
      });
      return out;
    }
    if (VIDEO_BLOB) {
      const r = await blob().list(Object.assign({ prefix: 'videos/', limit: 1000 }, blobAuth(req)));
      return r.blobs.map(b => ({ name: b.pathname.replace(/^videos\//, ''), path: b.url, size: b.size, modified: new Date(b.uploadedAt).getTime(), video: true }));
    }
    return (await files.list('assets/video')).filter(f => /\.(mp4|webm|mov)$/i.test(f.name)).map(f => Object.assign(f, { video: true }));
  } catch (e) { return []; }
}

/* ------------------------------------------------------------ plumbing */
function send(res, code, data, headers) {
  res.statusCode = code;
  res.setHeader('Content-Type', typeof data === 'string' ? 'text/html; charset=utf-8' : 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [k, v] of Object.entries(headers || {})) res.setHeader(k, v);
  res.end(typeof data === 'string' ? data : JSON.stringify(data));
}
async function body(req, max) {
  max = max || 8e6;
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) { if (JSON.stringify(req.body).length > max) throw Object.assign(new Error('That is too large.'), { status: 413 }); return req.body; }
  if (typeof req.body === 'string') { if (req.body.length > max) throw Object.assign(new Error('That is too large.'), { status: 413 }); try { return JSON.parse(req.body); } catch (e) { return {}; } }
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw Object.assign(new Error('That file is too large.'), { status: 413 }); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return {}; }
}
function query(req) { return Object.fromEntries(new URL(req.url, 'http://x').searchParams); }
function fail(status, message) { const e = new Error(message); e.status = status; throw e; }
function cookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
const now = () => new Date().toISOString();
const clean = (s, n) => String(s == null ? '' : s).trim().slice(0, n || 200);
const phoneKey = p => String(p || '').replace(/[^\d]/g, '');
// Compare secrets in constant time so their length or content cannot be guessed from timing.
function same(a, b) {
  const x = crypto.createHash('sha256').update(String(a == null ? '' : a)).digest();
  const y = crypto.createHash('sha256').update(String(b == null ? '' : b)).digest();
  return crypto.timingSafeEqual(x, y) && String(a) === String(b);
}
// The visitor's address as Vercel reports it (not the spoofable first entry of x-forwarded-for).
function clientIp(req) {
  const h = req.headers;
  return String(h['x-real-ip'] || h['x-vercel-forwarded-for'] || String(h['x-forwarded-for'] || '').split(',').pop() || (req.socket && req.socket.remoteAddress) || 'unknown').trim();
}
const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
const MIN_PASSWORD = 10;

/* ------------------------------------------------------------ team and roles */
const ROLES = {
  admin:     { label: 'Admin', can: ['dashboard', 'bookings', 'customers', 'website', 'team'] },
  manager:   { label: 'Manager', can: ['dashboard', 'bookings', 'customers', 'website'] },
  editor:    { label: 'Website editor', can: ['dashboard', 'website'] },
  frontdesk: { label: 'Front desk', can: ['dashboard', 'bookings', 'customers'] }
};
function hashPassword(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  return { salt, hash: crypto.scryptSync(String(pw), salt, 32).toString('hex') };
}
// The owner (the first account ever made, or one marked as owner) can never be
// demoted, switched off, removed, renamed or have their password reset by anyone else.
function ownerOf(users) {
  const list = Object.values(users || {});
  const marked = list.find(u => u.owner);
  if (marked) return marked.email;
  const first = list.sort((a, b) => String(a.created || '').localeCompare(String(b.created || '')))[0];
  return first ? first.email : null;
}
function publicUser(u, owner) { return u && { email: u.email, name: u.name, role: u.role, created: u.created, last_login: u.last_login, disabled: !!u.disabled, owner: !!owner && u.email === owner, twofa: has2fa(u), twofa_at: u.totp && u.totp.at, backup_left: (u.backup || []).length, can: (ROLES[u.role] || {}).can || [] }; }

// __Host- cookies are only accepted over HTTPS, for this exact host, on every path.
const COOKIE = store.LOCAL ? 'tal_admin' : '__Host-tal_admin';
const DAYS = 7;
function sign(s) { return crypto.createHmac('sha256', store.secret()).update(s).digest('base64url'); }
// Changes when the password changes or two-step sign-in is set up or reset: that signs the person out everywhere.
const sessionVersion = u => u.hash.slice(0, 8) + (u.totp ? u.totp.v : '');
const has2fa = u => !!(u && u.totp && u.totp.on);
function sessionCookie(user) {
  const payload = Buffer.from(JSON.stringify({ e: user.email, x: Date.now() + DAYS * 864e5, v: sessionVersion(user) })).toString('base64url');
  return COOKIE + '=' + payload + '.' + sign(payload) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + DAYS * 86400 + (store.LOCAL ? '' : '; Secure');
}
async function currentUser(req) {
  const raw = cookies(req)[COOKIE];
  if (!raw || !store.secret()) return null;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig || !same(sign(payload), sig)) return null;
  let s; try { s = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch (e) { return null; }
  if (!s.x || s.x < Date.now() || s.k) return null;  // s.k: a half-way sign-in pass, not a session
  const u = await store.get('users', s.e);
  if (!u || u.disabled || sessionVersion(u) !== s.v) return null; // a password change signs everyone out
  return u;
}
function need(user, area) { if (!user) fail(401, 'Please sign in.'); if (!(ROLES[user.role] || { can: [] }).can.includes(area)) fail(403, 'Your role cannot do that.'); }

async function log(user, type, text, extra) {
  await store.set('activity', store.id('a'), Object.assign({ at: now(), by: user ? user.name : 'Website', type, text }, extra || {}));
}

/* ------------------------------------------------------------ bookings and customers */
async function upsertCustomer(b, consent) {
  const key = phoneKey(b.phone);
  if (!key) return null;
  const c = (await store.get('customers', key)) || { key, first_seen: b.created, bookings: 0, guests: 0, tags: [], consent: { email: false, whatsapp: false } };
  c.name = b.name || c.name;
  c.phone = b.phone || c.phone;
  if (b.email) c.email = b.email;
  c.last_seen = b.created;
  c.bookings = (c.bookings || 0) + 1;
  c.guests = (c.guests || 0) + (Number(b.guests) || 0);
  if (consent) c.consent = { email: !!c.email, whatsapp: true, at: b.created, source: b.source === 'website' ? 'Booking form' : 'Added by staff' };
  await store.set('customers', key, c);
  return key;
}

async function createBooking(input, source, user) {
  const b = {
    id: store.id('b'), created: now(), source,
    name: clean(input.name, 80), phone: clean(input.phone, 30).replace(/[^\d+()\s-]/g, ''), email: clean(input.email, 120).toLowerCase(),
    date: /^\d{4}-\d{2}-\d{2}$/.test(input.date || '') ? input.date : '',
    time: /^\d{2}:\d{2}$/.test(input.time || '') ? input.time : '',
    guests: Math.max(0, Math.min(200, parseInt(input.guests, 10) || 0)),
    notes: clean(input.notes, 1200), status: user && ALLOWED_STATUS.includes(input.status) ? input.status : 'new', marketing: input.marketing === true,
    history: [{ at: now(), by: user ? user.name : 'Website', status: 'new' }]
  };
  if (!b.name || phoneKey(b.phone).length < 7 || phoneKey(b.phone).length > 15) fail(400, 'A name and phone number are needed.');
  if (b.email && !EMAIL_RE.test(b.email)) fail(400, 'Please check the email address.');
  b.customer = await upsertCustomer(b, b.marketing);
  await store.set('bookings', b.id, b);
  await log(user, 'booking', (user ? 'Added a booking for ' : 'New table request from ') + b.name, { ref: b.id });
  return b;
}

const ALLOWED_STATUS = ['new', 'confirmed', 'seated', 'completed', 'cancelled', 'no_show'];

/* ------------------------------------------------------------ website content */
let build = null;
function cms() { if (!build) build = { b: require('../tools/cms/build'), lib: require('../tools/cms/lib') }; return build; }
function pageInfo(name) { const p = cms().lib.PAGES.find(x => x.name === name); if (!p) fail(404, 'No such page.'); return p; }
function schemaFor(p) {
  return cms().lib.readSchema(p.file).sections.map(s => ({
    key: s.key, label: s.label,
    fields: s.fields.map(f => ({ key: f.key, label: f.label, type: f.type, long: !!f.long, mobile: !!f.mobile })),
    lists: s.lists.map(l => ({ key: l.key, label: l.label, item: l.item, fields: l.fields.map(f => ({ key: f.key, label: f.label, type: f.type, long: !!f.long })) })),
    rich: s.rich.map(r => ({ key: r.key, label: r.label }))
  }));
}
// Fields added to a page after its content was first saved: start them with
// what the page shows today, so the editor never opens them empty.
function withDefaults(content, p, site) {
  if (!content || typeof content !== 'object') return content;
  const c = JSON.parse(JSON.stringify(content));
  // The page's own text holds the original contact details; show the current ones.
  const T = cms().b.TEMPLATE_SITE, s = site || {};
  const tel = x => 'tel:' + String(x).replace(/[^\d+]/g, '');
  const cur = x => {
    if (typeof x === 'string') {
      if (s.phone) x = x.split(tel(T.phone)).join(tel(s.phone)).split(T.phone).join(s.phone);
      if (s.email) x = x.split(T.email).join(s.email);
      return x;
    }
    if (Array.isArray(x)) return x.map(cur);
    if (x && typeof x === 'object') { const o = {}; for (const k in x) o[k] = cur(x[k]); return o; }
    return x;
  };
  for (const s of cms().lib.readSchema(p.file).sections) {
    const v = c[s.key] && typeof c[s.key] === 'object' ? c[s.key] : (c[s.key] = {});
    s.fields.forEach(f => {
      if (f.type === 'link' && typeof v[f.key] === 'string') v[f.key] = { label: v[f.key], href: f.value && f.value.href || '' }; // was a text-only button
      if (v[f.key] === undefined && f.value != null) v[f.key] = cur(f.value);
    });
    s.lists.forEach(l => { if (v[l.key] === undefined) v[l.key] = cur(l.value); });
  }
  return c;
}
async function readJsonFile(p, fallback) { const t = await files.read(p); try { return t ? JSON.parse(t) : fallback; } catch (e) { return fallback; } }

/* ------------------------------------------------------------ handlers */
const routes = {};

routes.me = async (req, user) => {
  const users = await store.all('users').catch(() => ({}));
  return {
    user: publicUser(user, ownerOf(users)), roles: Object.fromEntries(Object.entries(ROLES).map(([k, v]) => [k, v.label])),
    setup: { needsOwner: !Object.keys(users).length, local: store.LOCAL, database: store.READY, database_live: store.REMOTE, files: files.READY, files_live: files.USE_GITHUB, videos: VIDEO_ON || (store.LOCAL && !files.USE_GITHUB), secret: !!store.secret(), code: !!process.env.ADMIN_SETUP_CODE }
  };
};

routes.setup = async (req) => {
  const b = await body(req);
  if (Object.keys(await store.all('users')).length) fail(400, 'The first account already exists. Please sign in.');
  if ((await store.hit('setup:' + clientIp(req), 3600)) > 10) fail(429, 'Too many tries. Please wait an hour.');
  if (!store.LOCAL && (!process.env.ADMIN_SETUP_CODE || !same(b.code, process.env.ADMIN_SETUP_CODE))) fail(403, 'That setup code is not right.');
  if (!store.secret()) fail(503, 'SESSION_SECRET is missing.');
  const email = clean(b.email, 120).toLowerCase();
  if (!EMAIL_RE.test(email) || String(b.password || '').length < MIN_PASSWORD) fail(400, 'Use a real email and a password of at least ' + MIN_PASSWORD + ' characters.');
  const u = Object.assign({ email, name: clean(b.name, 60) || email, role: 'admin', owner: true, created: now() }, hashPassword(b.password));
  await store.set('users', email, u);
  return { ok: true, _cookie: sessionCookie(u), user: publicUser(u) };
};

routes.login = async (req) => {
  const b = await body(req);
  const email = clean(b.email, 120).toLowerCase();
  if ((await store.hit('login-ip:' + clientIp(req), 900)) > 30 || (await store.hit('login:' + email, 900)) > 8) fail(429, 'Too many tries. Please wait 15 minutes.');
  const u = await store.get('users', email);
  // Hash even when the account does not exist, so response time does not reveal which emails have accounts.
  const h = hashPassword(String(b.password || '').slice(0, 200), u ? u.salt : 'no-such-user').hash;
  const ok = u && !u.disabled && same(h, u.hash);
  if (!ok) fail(401, 'That email and password do not match.');
  if (has2fa(u)) {
    // Password right: now the code from their phone, within 5 minutes.
    const pass = Buffer.from(JSON.stringify({ e: u.email, x: Date.now() + 5 * 60e3, v: sessionVersion(u), k: '2fa' })).toString('base64url');
    return { ok: true, need_code: true, ticket: pass + '.' + sign(pass) };
  }
  u.last_login = now();
  await store.set('users', email, u);
  return { ok: true, _cookie: sessionCookie(u), user: publicUser(u) };
};

// Second step of signing in: the 6-digit code, or a backup code.
routes.login2 = async (req) => {
  const b = await body(req, 5000);
  const [pass, sig] = String(b.ticket || '').split('.');
  if (!pass || !sig || !same(sign(pass), sig)) fail(401, 'Please sign in again.');
  let t; try { t = JSON.parse(Buffer.from(pass, 'base64url').toString()); } catch (e) { fail(401, 'Please sign in again.'); }
  if (t.k !== '2fa' || !t.x || t.x < Date.now()) fail(401, 'That took too long. Please sign in again.');
  if ((await store.hit('otp:' + t.e, 900)) > 8 || (await store.hit('otp-ip:' + clientIp(req), 900)) > 30) fail(429, 'Too many tries. Please wait 15 minutes.');
  const u = await store.get('users', t.e);
  if (!u || u.disabled || !has2fa(u) || sessionVersion(u) !== t.v) fail(401, 'Please sign in again.');
  const code = String(b.code || '').trim();
  let ok = false;
  if (/^\d[\d\s]{5,7}$/.test(code)) {
    let secret;
    // Encrypted with another SESSION_SECRET (e.g. accounts copied from another host): say so instead of failing.
    try { secret = twofa.open(u.totp.s, store.secret()); }
    catch (e) { fail(401, 'Your two-step code cannot be checked on this server yet. Sign in with one of your backup codes, then set up two-step sign-in again under Your account, or ask an admin to reset it.'); }
    const st = twofa.check(secret, code, u.totp.last);
    if (st >= 0) { u.totp.last = st; ok = true; }
  } else if (code) {
    const hsh = twofa.hashCode(code, u.email);
    const i = (u.backup || []).findIndex(x => same(x, hsh));
    if (i >= 0) { u.backup.splice(i, 1); ok = true; await log(u, 'team', u.name + ' signed in with a backup code (' + u.backup.length + ' left)'); }
  }
  if (!ok) fail(401, 'That code is not right. Check the time on your phone, or use a backup code.');
  u.last_login = now();
  await store.set('users', u.email, u);
  return { ok: true, _cookie: sessionCookie(u), user: publicUser(u) };
};

// Setting up two-step sign-in (and moving it to a new phone, and new backup codes).
routes.twofa = async (req, user) => {
  if (!user) fail(401, 'Please sign in.');
  const b = await body(req, 5000);
  if ((await store.hit('2fa-setup:' + user.email, 900)) > 20) fail(429, 'Too many tries. Please wait 15 minutes.');
  const pwOk = () => same(hashPassword(String(b.password || '').slice(0, 200), user.salt).hash, user.hash);
  if (b.action === 'start') {
    if (has2fa(user) && !pwOk()) fail(400, 'Your password is not right.');
    const secret = twofa.newSecret();
    user.totp_pending = twofa.seal(secret, store.secret());
    await store.set('users', user.email, user);
    return { uri: twofa.uri(secret, user.email), secret };
  }
  if (b.action === 'confirm') {
    if (!user.totp_pending) fail(400, 'Please start again.');
    const secret = twofa.open(user.totp_pending, store.secret());
    const st = twofa.check(secret, b.code);
    if (st < 0) fail(400, 'That code is not right. Type the 6 digits your app shows now.');
    const codes = twofa.newBackupCodes(10);
    const moved = has2fa(user);
    user.totp = { s: user.totp_pending, on: true, v: crypto.randomBytes(3).toString('hex'), at: now(), last: st };
    user.backup = codes.map(c => twofa.hashCode(c, user.email));
    delete user.totp_pending;
    await store.set('users', user.email, user);
    await log(user, 'team', user.name + (moved ? ' moved two-step sign-in to a new phone' : ' turned on two-step sign-in'));
    return { ok: true, codes, _cookie: sessionCookie(user), user: publicUser(user) };
  }
  if (b.action === 'codes') {
    if (!has2fa(user)) fail(400, 'Two-step sign-in is not on.');
    if (!pwOk()) fail(400, 'Your password is not right.');
    const codes = twofa.newBackupCodes(10);
    user.backup = codes.map(c => twofa.hashCode(c, user.email));
    await store.set('users', user.email, user);
    await log(user, 'team', user.name + ' made new backup codes');
    return { ok: true, codes };
  }
  fail(400, 'Unknown action.');
};
routes.logout = async () => ({ ok: true, _cookie: COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (store.LOCAL ? '' : '; Secure') });

routes.password = async (req, user) => {
  if (!user) fail(401, 'Please sign in.');
  const b = await body(req, 10000);
  if ((await store.hit('pw:' + user.email, 900)) > 8) fail(429, 'Too many tries. Please wait 15 minutes.');
  if (!same(hashPassword(String(b.current || '').slice(0, 200), user.salt).hash, user.hash)) fail(400, 'Your current password is not right.');
  if (String(b.next || '').length < MIN_PASSWORD || String(b.next).length > 200) fail(400, 'Use at least ' + MIN_PASSWORD + ' characters.');
  if (b.next === b.current) fail(400, 'Choose a new password, not the current one.');
  Object.assign(user, hashPassword(b.next));
  await store.set('users', user.email, user);
  return { ok: true, _cookie: sessionCookie(user) };
};

/* team */
routes.users = async (req, user) => {
  need(user, 'team');
  const everyone = await store.all('users');
  const owner = ownerOf(everyone);
  if (req.method === 'GET') return { users: Object.values(everyone).map(u => publicUser(u, owner)) };
  const b = await body(req);
  const email = clean(b.email, 120).toLowerCase();
  if (req.method === 'POST') {
    if (!EMAIL_RE.test(email)) fail(400, 'Please enter a valid email.');
    if (await store.get('users', email)) fail(400, 'That person already has an account.');
    if (!ROLES[b.role]) fail(400, 'Choose a role.');
    const temp = crypto.randomBytes(9).toString('base64url');
    const u = Object.assign({ email, name: clean(b.name, 60) || email, role: b.role, created: now(), invited_by: user.name }, hashPassword(temp));
    await store.set('users', email, u);
    await log(user, 'team', 'Added ' + u.name + ' as ' + ROLES[b.role].label);
    return { user: publicUser(u, owner), password: temp };
  }
  const u = await store.get('users', email);
  if (!u) fail(404, 'No such person.');
  const isOwner = u.email === owner, byOwner = user.email === owner;
  if (isOwner && !byOwner) fail(403, u.name + ' owns this admin. Only they can change their own account.');
  if (req.method === 'PATCH') {
    if (typeof b.name === 'string') {
      const name = clean(b.name, 60);
      if (!name) fail(400, 'Please enter a name.');
      if (name !== u.name) { await log(user, 'team', 'Renamed ' + u.name + ' to ' + name); u.name = name; }
    }
    if (b.role && ROLES[b.role]) { if (u.email === user.email && b.role !== 'admin') fail(400, 'You cannot remove your own admin role.'); if (u.role !== b.role) await log(user, 'team', 'Changed ' + u.name + ' to ' + ROLES[b.role].label); u.role = b.role; }
    if (typeof b.disabled === 'boolean') { if (u.email === user.email) fail(400, 'You cannot switch off your own account.'); if (u.disabled !== b.disabled) await log(user, 'team', (b.disabled ? 'Switched off ' : 'Switched on ') + u.name); u.disabled = b.disabled; }
    if (b.reset2fa) {
      if (u.email === user.email) fail(400, 'Use Your account to move two-step sign-in to a new phone.');
      delete u.totp; delete u.backup; delete u.totp_pending;
      await log(user, 'team', 'Reset two-step sign-in for ' + u.name);
    }
    let temp;
    if (b.reset) { temp = crypto.randomBytes(9).toString('base64url'); Object.assign(u, hashPassword(temp)); }
    await store.set('users', email, u);
    return { user: publicUser(u, owner), password: temp };
  }
  if (req.method === 'DELETE') {
    if (u.email === user.email) fail(400, 'You cannot delete your own account.');
    if (isOwner) fail(403, 'The owner’s account cannot be removed.');
    await store.del('users', email);
    await log(user, 'team', 'Removed ' + u.name);
    return { ok: true };
  }
};

/* bookings */
routes.bookings = async (req, user) => {
  if (req.method === 'GET') { need(user, 'dashboard'); return { bookings: Object.values(await store.all('bookings')) }; }
  need(user, 'bookings');
  const b = await body(req);
  if (req.method === 'POST') return { booking: await createBooking(b, ['phone', 'walk-in', 'whatsapp', 'email', 'website'].includes(b.source) ? b.source : 'phone', user) };
  const cur = await store.get('bookings', b.id);
  if (!cur) fail(404, 'That booking no longer exists.');
  if (req.method === 'PATCH') {
    for (const k of ['name', 'phone', 'email', 'notes', 'staff_note', 'table']) if (k in b) cur[k] = clean(b[k], k === 'notes' || k === 'staff_note' ? 1200 : 120);
    if ('date' in b) cur.date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : cur.date;
    if ('time' in b) cur.time = /^\d{2}:\d{2}$/.test(b.time || '') ? b.time : cur.time;
    if ('guests' in b) cur.guests = Math.max(0, Math.min(200, parseInt(b.guests, 10) || 0));
    if (b.status && b.status !== cur.status) {
      if (!ALLOWED_STATUS.includes(b.status)) fail(400, 'Unknown status.');
      cur.status = b.status;
      cur.history = (cur.history || []).concat({ at: now(), by: user.name, status: b.status });
      await log(user, 'booking', 'Marked ' + cur.name + ' as ' + b.status.replace('_', ' '), { ref: cur.id });
    }
    await store.set('bookings', cur.id, cur);
    return { booking: cur };
  }
  if (req.method === 'DELETE') { await store.del('bookings', cur.id); await log(user, 'booking', 'Deleted the booking for ' + cur.name); return { ok: true }; }
};

/* customers */
routes.customers = async (req, user) => {
  need(user, 'customers');
  if (req.method === 'GET') return { customers: Object.values(await store.all('customers')) };
  const b = await body(req);
  if (req.method === 'POST') {
    const key = phoneKey(b.phone);
    if (key.length < 7) fail(400, 'Please enter a phone number with the country code.');
    if (await store.get('customers', key)) fail(400, 'A customer with that number already exists.');
    const c = { key, name: clean(b.name, 80), phone: clean(b.phone, 30), email: clean(b.email, 120).toLowerCase(), first_seen: now(), last_seen: now(), bookings: 0, guests: 0, tags: (b.tags || []).map(t => clean(t, 30)).filter(Boolean),
      consent: { email: !!b.consent_email, whatsapp: !!b.consent_whatsapp, at: now(), source: 'Added by ' + user.name }, notes: clean(b.notes, 1200) };
    await store.set('customers', key, c);
    return { customer: c };
  }
  const c = await store.get('customers', b.key);
  if (!c) fail(404, 'No such customer.');
  if (req.method === 'PATCH') {
    for (const k of ['name', 'email', 'notes']) if (k in b) c[k] = clean(b[k], k === 'notes' ? 1200 : 120);
    if (Array.isArray(b.tags)) c.tags = b.tags.map(t => clean(t, 30)).filter(Boolean);
    if (b.consent) {
      c.consent = Object.assign({}, c.consent, { email: !!b.consent.email, whatsapp: !!b.consent.whatsapp, at: now(), source: 'Changed by ' + user.name });
      if (b.consent.email && c.unsubscribed) delete c.unsubscribed.email;
    }
    await store.set('customers', c.key, c);
    return { customer: c };
  }
  if (req.method === 'DELETE') {
    // A person's request to be forgotten: remove them and their bookings.
    const all = await store.all('bookings');
    for (const bk of Object.values(all)) if (bk.customer === c.key) await store.del('bookings', bk.id);
    await store.del('customers', c.key);
    await log(user, 'customer', 'Deleted customer ' + (c.name || c.phone) + ' and their bookings');
    return { ok: true };
  }
};

routes.activity = async (req, user) => {
  need(user, 'dashboard');
  // The full list (for the change log) is for admins; the dashboard shows the latest few.
  const all = query(req).all && (ROLES[user.role] || { can: [] }).can.includes('team');
  const a = Object.values(await store.all('activity')).sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, all ? 500 : 60);
  return { activity: a };
};

/* website change log: who changed what and when, and undo (admins only) */
routes.history = async (req, user) => {
  need(user, 'team');
  const q = query(req);
  const h = require('./history');
  if (q.sha) { const d = await h.detail(q.sha); if (!d) fail(404, 'That change could not be found.'); return { change: d }; }
  return { changes: await h.list(q.page) };
};
routes.undo = async (req, user) => {
  need(user, 'team');
  const b = await body(req, 10000);
  if ((await store.hit('undo:' + user.email, 3600)) > 60) fail(429, 'That is a lot of undos in an hour. Please wait a little.');
  const r = await require('./history').undo(String(b.sha || ''), user, { force: b.force === true, dry: b.dry === true });
  if (!b.dry) await log(user, 'website', 'Undid a change: ' + String(b.message || b.sha).slice(0, 120));
  return Object.assign({ ok: true, live: files.USE_GITHUB ? 'soon' : 'now' }, r);
};

/* website: pages, drafts, preview, settings, media */
routes.pages = async (req, user) => {
  need(user, 'dashboard');
  const drafts = await store.all('drafts').catch(() => ({}));
  return { pages: cms().lib.PAGES.map(p => ({ name: p.name, label: p.label, file: p.file, draft: !!drafts['page:' + p.name], draft_at: drafts['page:' + p.name] && drafts['page:' + p.name].at, draft_by: drafts['page:' + p.name] && drafts['page:' + p.name].by })) };
};
// A picture replaced while its phone version was left as it was (an old draft, or an
// admin tab opened before phone pictures could be chosen): phones get the new picture too.
function followMainPicture(next, live) {
  if (!next || typeof next !== 'object' || !live || typeof live !== 'object') return;
  if (typeof next.src === 'string' && 'mobile_src' in next && next.src !== live.src && next.mobile_src === live.mobile_src) next.mobile_src = next.src;
  Object.keys(next).forEach(k => followMainPicture(next[k], live[k]));
}
routes.page = async (req, user) => {
  need(user, 'website');
  const q = query(req);
  const p = pageInfo(q.name);
  const filePath = 'content/pages/' + p.name + '.json';
  if (req.method === 'GET') {
    const published = await readJsonFile(filePath, {});
    const draft = await store.get('drafts', 'page:' + p.name);
    const site = await readJsonFile('content/site.json', {});
    return { page: { name: p.name, label: p.label, file: p.file }, published: withDefaults(published, p, site), draft: draft && withDefaults(draft.content, p, site), draft_at: draft && draft.at, draft_by: draft && draft.by, schema: schemaFor(p) };
  }
  const b = await body(req);
  if (b.action === 'draft') { await store.set('drafts', 'page:' + p.name, { at: now(), by: user.name, content: b.content }); return { ok: true, at: now() }; }
  if (b.action === 'discard') { await store.del('drafts', 'page:' + p.name); return { ok: true }; }
  if (b.action === 'publish') {
    if (!b.content || typeof b.content !== 'object' || Array.isArray(b.content)) fail(400, 'Nothing to publish.');
    followMainPicture(b.content, await readJsonFile(filePath, {}));
    await files.write(filePath, JSON.stringify(b.content, null, 2) + '\n', 'Update ' + p.label + ' page (' + user.name + ')', user);
    await store.del('drafts', 'page:' + p.name);
    await log(user, 'website', 'Published the ' + p.label + ' page');
    return { ok: true, live: files.USE_GITHUB ? 'soon' : 'now' };
  }
  fail(400, 'Unknown action.');
};
routes.render = async (req, user) => {
  need(user, 'website');
  const b = await body(req);
  const p = pageInfo(b.name);
  const { b: bld } = cms();
  const site = Object.assign({}, bld.DEFAULT_SITE, b.site || await readJsonFile('content/site.json', {}));
  const menus = (await readJsonFile('content/menus.json', null)) || bld.loadMenus();
  return send.raw(bld.renderPage(p, b.content || {}, site, menus, { edit: true }));
};
routes.settings = async (req, user) => {
  need(user, 'website');
  const q = query(req);
  const which = q.file === 'menus' ? 'menus' : 'site';
  const p = 'content/' + which + '.json';
  if (req.method === 'GET') { const d = await readJsonFile(p, which === 'site' ? cms().b.DEFAULT_SITE : {}); return { data: which === 'site' ? Object.assign({}, cms().b.DEFAULT_SITE, d) : d }; }
  const b = await body(req, 500000);
  if (!b.data || typeof b.data !== 'object' || Array.isArray(b.data) || !Object.keys(b.data).length) fail(400, 'Nothing to save.');
  await files.write(p, JSON.stringify(b.data, null, 2) + '\n', 'Update ' + (which === 'site' ? 'site settings' : 'menus') + ' (' + user.name + ')', user);
  await log(user, 'website', which === 'site' ? 'Updated the site settings (contact, hours, menu and footer)' : 'Updated the menus');
  return { ok: true, live: files.USE_GITHUB ? 'soon' : 'now' };
};
routes.media = async (req, user) => {
  need(user, 'website');
  const q = query(req);
  if (req.method === 'GET') {
    const dir = q.dir === 'menus' ? 'assets/menus' : q.dir === 'menu-pages' ? 'assets/img/menus' : 'assets/img';
    const out = (await files.list(dir)).filter(f => /\.(jpe?g|png|webp|gif|pdf)$/i.test(f.name));
    if (!q.dir) out.push(...await listVideos(req));
    return { files: out };
  }
  const b = await body(req, store.LOCAL ? VIDEO_MAX * 1.4 : undefined);
  if (req.method === 'POST' && b.dir === 'video') { // on this computer only; the live site uses the video store
    if (!store.LOCAL || files.USE_GITHUB) fail(400, 'Videos go to the video store.');
    const buf = Buffer.from(String(b.data || '').replace(/^data:[^,]+,/, ''), 'base64');
    const kind = sniff(buf);
    if (!['mp4', 'mov', 'webm'].includes(kind)) fail(400, 'Please upload an MP4 or WebM video.');
    if (buf.length > VIDEO_MAX) fail(413, 'That video is over 200 MB.');
    const existing = new Set((await files.list('assets/video')).map(f => f.name));
    const base = slugName(b.name) || 'video';
    let name = base + '.' + kind, n = 2;
    while (existing.has(name)) name = base + '-' + (n++) + '.' + kind;
    await files.write('assets/video/' + name, buf, 'Upload ' + name + ' (' + user.name + ')', user);
    await log(user, 'media', 'Uploaded video ' + name);
    return { file: { name, path: '/assets/video/' + name, size: buf.length, video: true } };
  }
  if (req.method === 'POST') {
    const dir = b.dir === 'menus' ? 'assets/menus' : b.dir === 'menu-pages' ? 'assets/img/menus' : 'assets/img';
    const base = path.basename(String(b.name || 'picture')).toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'picture';
    const buf0 = Buffer.from(String(b.data || '').replace(/^data:[^,]+,/, ''), 'base64');
    const kind = sniff(buf0);
    const okKinds = dir === 'assets/menus' ? ['pdf'] : ['jpg', 'png', 'webp', 'gif'];
    if (!kind || !okKinds.includes(kind)) fail(400, dir === 'assets/menus' ? 'Please upload a PDF.' : 'Please upload a JPG, PNG, WebP or GIF picture.');
    const ext = kind;
    const existing = new Set((await files.list(dir)).map(f => f.name));
    let name = base + '.' + ext.toLowerCase(), n = 2;
    while (existing.has(name)) name = base + '-' + (n++) + '.' + ext.toLowerCase();
    const buf = buf0;
    if (!buf.length) fail(400, 'That file is empty.');
    if (buf.length > 5.5e6) fail(413, 'That file is over 5 MB.');
    await files.write(dir + '/' + name, buf, 'Upload ' + name + ' (' + user.name + ')', user);
    await log(user, 'media', 'Uploaded ' + name);
    return { file: { name, path: '/' + dir + '/' + name, size: buf.length } };
  }
  if (req.method === 'DELETE') {
    const isBlob = VIDEO_URL.test(String(b.path || ''));
    const onServer = !isBlob && serverVideoFile(b.path);
    const p = isBlob ? String(b.path) : String(b.path || '').replace(/^\//, '');
    if (!isBlob) files.check(p);
    // Refuse if a page or setting still uses it.
    const { lib } = cms();
    const used = [];
    for (const pg of lib.PAGES) {
      const c = await files.read('content/pages/' + pg.name + '.json') || '';
      const t = require('fs').readFileSync(path.join(lib.ROOT, pg.file), 'utf8');
      if (c.includes(p) || t.includes(p)) used.push(pg.label);
    }
    if (((await files.read('content/menus.json')) || '').includes(p)) used.push('Menus');
    if (used.length) fail(400, 'Still used on: ' + used.join(', ') + '. Replace it there first.');
    if (isBlob) { if (!VIDEO_BLOB) fail(503, 'The video store is not connected.'); await blob().del(p, blobAuth(req)); }
    else if (onServer) require('fs').unlinkSync(onServer);
    else await files.remove(p, 'Delete ' + p + ' (' + user.name + ')');
    await log(user, 'media', 'Deleted ' + path.basename(p));
    return { ok: true };
  }
};
// A short-lived pass for the browser to send one video to the video store.
routes.videotoken = async (req, user) => {
  need(user, 'website');
  const b = await body(req, 5000);
  if ((await store.hit('video:' + user.email, 3600)) > 60) fail(429, 'That is a lot of videos in an hour. Please wait a little.');
  let ext = Object.keys(VIDEO_TYPES).find(k => VIDEO_TYPES[k] === b.type);
  if (!ext) { const m = /\.(mp4|webm|mov)$/i.exec(String(b.name || '')); if (m) ext = m[1].toLowerCase(); }
  if (!ext) fail(400, 'Please upload an MP4 or WebM video.');
  const size = Number(b.size) || 0;
  if (!size) fail(400, 'That file is empty.');
  if (size > VIDEO_MAX) fail(413, 'That video is over 200 MB. Please shorten or compress it first.');
  if (!VIDEO_ON) {
    if (store.LOCAL && !files.USE_GITHUB) return { local: true };
    fail(503, 'Video uploads are not switched on yet: the video store still needs connecting.');
  }
  const pathname = 'videos/' + (slugName(b.name) || 'video') + '.' + ext;
  const contentType = VIDEO_TYPES[ext];
  const validUntil = Date.now() + 30 * 60e3;
  await log(user, 'media', 'Uploaded video ' + pathname.slice(7));
  if (VIDEO_DIR) {
    // A pass for /api/video-upload (hosting/bluehost/public/api/video-upload.php):
    // one file, this name and type, at most this size, for 30 minutes.
    const pass = Buffer.from(JSON.stringify({ n: slugName(b.name) || 'video', e: ext, s: Math.min(size, VIDEO_MAX), x: Math.floor(validUntil / 1000), u: user.email })).toString('base64url');
    return { server: true, url: '/api/video-upload?t=' + pass + '.' + crypto.createHmac('sha256', store.secret()).update('video:' + pass).digest('base64url'), pathname, contentType };
  }
  if (VIDEO_TOKEN) {
    const token = await require('@vercel/blob/client').generateClientTokenFromReadWriteToken({
      token: VIDEO_TOKEN, pathname, allowedContentTypes: [contentType], maximumSizeInBytes: VIDEO_MAX, addRandomSuffix: true, validUntil
    });
    return { token, pathname, contentType, storeId: VIDEO_TOKEN.split('_')[3] };
  }
  // Current stores: a signed upload link for this one file, type and size.
  const signed = await blob().issueSignedToken(Object.assign({ pathname, operations: ['put'], validUntil, maximumSizeInBytes: VIDEO_MAX, allowedContentTypes: [contentType] }, blobAuth(req)));
  const { presignedUrl } = await blob().presignUrl(signed, { operation: 'put', pathname, addRandomSuffix: true, allowedContentTypes: [contentType], maximumSizeInBytes: VIDEO_MAX });
  return { url: presignedUrl, pathname, contentType, storeId: String(VIDEO_STORE).replace(/^store_/, '') };
};

// Files saved but not yet on the live site (it republishes in about a minute).
routes.raw = async (req, user) => {
  need(user, 'website');
  const p = String(query(req).path || '').replace(/^\//, '');
  files.check(p);
  const buf = await files.read(p, true);
  if (!buf) fail(404, 'Not found');
  const ext = path.extname(p).toLowerCase();
  return send.file(buf, { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' }[ext] || 'application/octet-stream');
};

/* sample data, on this computer only */
routes.sample = async (req, user) => {
  need(user, 'team');
  if (!store.LOCAL) fail(400, 'Sample data is only for the preview on your computer.');
  const b = await body(req);
  for (const n of ['bookings', 'customers', 'activity']) await store.clear(n);
  if (b.action === 'clear') return { ok: true };
  await require('./sample').fill(store);
  return { ok: true };
};

// Requests that change things must come from this site's own pages.
function sameSite(req) {
  const origin = req.headers.origin;
  if (origin) { try { return new URL(origin).host === req.headers.host; } catch (e) { return false; } }
  const sfs = req.headers['sec-fetch-site'];
  return !sfs || sfs === 'same-origin' || sfs === 'none';
}
// What a file really is, from its first bytes (not its name).
function sniff(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'png';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (/^GIF8[79]a/.test(buf.slice(0, 6).toString('latin1'))) return 'gif';
  if (buf.slice(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf.slice(4, 8).toString('latin1') === 'ftyp') return buf.slice(8, 12).toString('latin1') === 'qt  ' ? 'mov' : 'mp4';
  if (buf.slice(0, 4).equals(Buffer.from([0x1A, 0x45, 0xDF, 0xA3]))) return 'webm';
  return null;
}

send.raw = html => ({ _raw: html });
send.file = (buf, type) => ({ _file: buf, _type: type });

async function handleAdmin(req, res) {
  try {
    const a = query(req).a;
    const fn = routes[a];
    if (!fn) return send(res, 404, { error: 'Unknown request.' });
    // Changes only from the admin page itself (no cross-site form posts).
    if (req.method !== 'GET') {
      if (!sameSite(req)) return send(res, 403, { error: 'Blocked.' });
      if (!/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'Send JSON.' });
    }
    const user = await currentUser(req).catch(() => null);
    if (user && !has2fa(user) && !['me', 'logout', 'twofa', 'login', 'login2', 'setup'].includes(a)) return send(res, 403, { error: 'Please set up two-step sign-in first.', twofa_needed: true });
    const out = await fn(req, user);
    if (out && out._raw) return send(res, 200, out._raw);
    if (out && out._file) { res.statusCode = 200; res.setHeader('Content-Type', out._type); res.setHeader('Cache-Control', 'private, max-age=300'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', out._type === 'application/pdf' ? "default-src 'none'; frame-ancestors 'none'" : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"); return res.end(out._file); }
    const headers = {};
    if (out && out._cookie) { headers['Set-Cookie'] = out._cookie; delete out._cookie; }
    send(res, 200, out || { ok: true }, headers);
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong on our side. Please try again.' });
  }
}

/* ------------------------------------------------------------ public */
async function handleBook(req, res) {
  try {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    if (!sameSite(req)) return send(res, 403, { error: 'Blocked.' });
    if (!/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'Send JSON.' });
    const b = await body(req, 20000);
    if (b.company) return send(res, 200, { ok: true }); // the hidden field: a bot filled it in
    const ip = clientIp(req);
    if ((await store.hit('book:' + ip, 3600)) > 8) return send(res, 429, { error: 'Too many requests. Please call us.' });
    // A ceiling for the whole site, so a flood from many addresses cannot fill the database.
    if ((await store.hit('book-all:' + new Date().toISOString().slice(0, 10), 86400)) > 400) return send(res, 429, { error: 'We cannot take more requests online today. Please call us.' });
    const booking = await createBooking(b, 'website', null);
    // Let the team know by email when sending is set up.
    const to = process.env.NOTIFY_EMAIL || 'reservations@thetalismanrestaurant.com';
    if (to) {
      const esc = s => String(s || '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
      messages.sendEmail({ to, subject: 'Table request: ' + booking.name + (booking.date ? ', ' + booking.date : ''), replyTo: booking.email || undefined,
        html: '<p><b>' + esc(booking.name) + '</b> · ' + esc(booking.phone) + (booking.email ? ' · ' + esc(booking.email) : '') + '</p><p>' + esc(booking.date || 'No date') + ' ' + esc(booking.time) + ' · ' + booking.guests + ' guests</p><p>' + esc(booking.notes) + '</p><p><a href="' + messages.SITE + '/admin/#/bookings">Open bookings</a></p>' }).catch(() => {});
    }
    send(res, 200, { ok: true });
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong. Please call us.' });
  }
}

module.exports = { handleAdmin, handleBook, ROLES };
