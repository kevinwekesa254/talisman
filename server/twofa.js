/* Two-step sign-in: a 6-digit code from an authenticator app (time-based,
   the standard every app supports), plus one-time backup codes.

   The app's secret is kept encrypted with a key made from SESSION_SECRET, so
   the database alone is not enough to make codes. */

const crypto = require('crypto');

const STEP = 30;          // seconds per code
const DIGITS = 6;
const ISSUER = 'Talisman Admin';

/* base32 (RFC 4648), as authenticator apps expect */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function b32decode(s) {
  const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const c of clean) { value = (value << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}

/* the code for one 30-second step (RFC 6238 / 4226, HMAC-SHA1) */
function hotp(key, counter) {
  const c = Buffer.alloc(8);
  c.writeUInt32BE(Math.floor(counter / 2 ** 32), 0); c.writeUInt32BE(counter >>> 0, 4);
  const h = crypto.createHmac('sha1', key).update(c).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, '0');
}
const stepNow = t => Math.floor((t || Date.now()) / 1000 / STEP);

// The step a code matches (this one, or one either side for clock drift), or -1.
function check(secretB32, code, notAfterStep, t) {
  const c = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(c)) return -1;
  const key = b32decode(secretB32), now = stepNow(t);
  for (const s of [now, now - 1, now + 1]) {
    if (notAfterStep != null && s <= notAfterStep) continue;   // each code works once
    const a = Buffer.from(hotp(key, s)), b = Buffer.from(c);
    if (crypto.timingSafeEqual(a, b)) return s;
  }
  return -1;
}

/* the secret, encrypted at rest */
function keyFrom(sessionSecret) { return crypto.createHash('sha256').update('talisman-2fa:' + sessionSecret).digest(); }
function seal(text, sessionSecret) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyFrom(sessionSecret), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map(b => b.toString('base64url')).join('.');
}
function open(sealed, sessionSecret) {
  const [iv, tag, enc] = String(sealed).split('.').map(s => Buffer.from(s, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', keyFrom(sessionSecret), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

function newSecret() { return b32encode(crypto.randomBytes(20)); }
function uri(secret, account) {
  return 'otpauth://totp/' + encodeURIComponent(ISSUER + ':' + account) + '?secret=' + secret + '&issuer=' + encodeURIComponent(ISSUER) + '&algorithm=SHA1&digits=' + DIGITS + '&period=' + STEP;
}

/* backup codes: shown once, kept only as hashes, each works once */
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
function newBackupCodes(n) {
  return Array.from({ length: n || 10 }, () => {
    const b = crypto.randomBytes(8);
    const s = Array.from(b, x => CODE_CHARS[x % CODE_CHARS.length]).join('');
    return s.slice(0, 4) + '-' + s.slice(4);
  });
}
const hashCode = (code, email) => crypto.createHash('sha256').update(String(email).toLowerCase() + ':' + String(code).toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');

module.exports = { check, seal, open, newSecret, uri, newBackupCodes, hashCode, stepNow, hotp, b32decode, b32encode };
