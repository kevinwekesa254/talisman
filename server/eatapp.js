/* Bookings from Eat App (the website's booking widget) into the admin.

   Eat App sends every new or changed reservation and guest to /api/eatapp
   (a "webhook"). Each message is signed with the webhook's secret, which is
   set on Vercel as EATAPP_WEBHOOK_SECRET; anything without the right
   signature is refused. Reservations become bookings, guests become customers.

   Eat App's format: JSON:API, { meta: { event, number, created_at }, data: { id, type, attributes, relationships }, included }. */

const crypto = require('crypto');
const store = require('./store');

const SECRET = () => process.env.EATAPP_WEBHOOK_SECRET || '';
const RESTAURANT = () => process.env.EATAPP_RESTAURANT_ID || '';
const MAX_AGE = 15 * 60;   // seconds: older messages are refused (the signature has no time of its own)

const now = () => new Date().toISOString();
const clean = (s, n) => String(s == null ? '' : s).trim().slice(0, n || 200);
const phoneKey = p => String(p || '').replace(/[^\d]/g, '');

function reply(res, code, data) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data || { ok: code < 300 }));
}
async function rawBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 1e6) throw Object.assign(new Error('too large'), { status: 413 }); chunks.push(c); }
  return Buffer.concat(chunks);
}
function signed(raw, header) {
  const expected = crypto.createHmac('sha256', SECRET()).update(raw).digest('hex');
  const got = String(header || '').trim().toLowerCase();
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

/* Eat App's reservation state -> the admin's booking status */
function statusOf(a) {
  const st = String(a.status || '').toLowerCase();
  if (a.canceled_status || a.canceled_at || /cancel|denied|declined|rejected/.test(st)) return 'cancelled';
  if (a.no_show_at || /no.?show/.test(st)) return 'no_show';
  if (a.finished_at || a.complete || /finish|complete|left|paid/.test(st)) return 'completed';
  if (a.seated_at || a.arrived_at || /seat|arriv/.test(st)) return 'seated';
  if (a.confirmed_at || /confirm|booked/.test(st)) return 'confirmed';
  return 'new';
}

/* guests -> customers */
async function saveGuest(g, initiator) {
  const a = g.attributes || {};
  const name = clean([a.first_name, a.last_name].filter(Boolean).join(' '), 80);
  const phone = clean(a.phone, 30);
  const email = clean(a.email, 120).toLowerCase();
  const key = phoneKey(phone) || 'ea' + String(g.id).replace(/[^a-z0-9]/gi, '').slice(0, 32);
  const c = (await store.get('customers', key)) || { key, first_seen: now(), bookings: 0, guests: 0, tags: [], consent: { email: false, whatsapp: false } };
  if (name) c.name = name;
  if (phone) c.phone = phone;
  if (email) c.email = email;
  c.eatapp_id = g.id;
  c.last_seen = c.last_seen || now();
  if (a.notes && !c.notes) c.notes = clean(a.notes, 1200);
  if (a.marketing_accepted_at && !(c.consent && c.consent.source === 'Eat App booking')) {
    c.consent = { email: !!c.email, whatsapp: !!c.phone, at: String(a.marketing_accepted_at), source: 'Eat App booking' };
  }
  await store.set('customers', key, c);
  await store.set('eatguests', g.id, { key, name: c.name || '', phone: c.phone || '', email: c.email || '' });
  // Bookings that arrived before their guest: fill in who they are.
  const all = await store.all('bookings');
  for (const b of Object.values(all)) {
    if (b.eatapp && b.eatapp.guest === g.id && (!b.name || !b.customer)) {
      b.name = b.name || c.name || 'Guest'; b.phone = b.phone || c.phone || ''; b.email = b.email || c.email || '';
      b.customer = key;
      await count(b, c);
      await store.set('bookings', b.id, b);
    }
  }
  return c;
}
// Each booking counts once towards the guest's totals.
async function count(b, c) {
  if (b.counted || !c) return;
  c.bookings = (c.bookings || 0) + 1;
  c.guests = (c.guests || 0) + (Number(b.guests) || 0);
  c.last_seen = b.date ? b.date + 'T' + (b.time || '00:00') + ':00' : now();
  b.counted = true;
  await store.set('customers', c.key, c);
}

/* reservations -> bookings */
async function saveReservation(r, included, event) {
  const a = r.attributes || {};
  const id = 'ea_' + String(r.id).replace(/[^a-z0-9-]/gi, '').slice(0, 40);
  const guestRef = r.relationships && r.relationships.guest && r.relationships.guest.data;
  const guestId = guestRef && guestRef.id;
  const guestObj = (included || []).find(x => x.type === 'guest' && x.id === guestId);
  let guest = null;
  if (guestObj) { const c = await saveGuest(guestObj); guest = { key: c.key, name: c.name, phone: c.phone, email: c.email }; }
  else if (guestId) guest = await store.get('eatguests', guestId);

  const prev = await store.get('bookings', id);
  const b = prev || { id, created: now(), source: 'eatapp', history: [], marketing: false };
  const start = String(a.start_time || '');
  b.date = /^\d{4}-\d{2}-\d{2}/.test(start) ? start.slice(0, 10) : (b.date || '');
  b.time = /T\d{2}:\d{2}/.test(start) ? start.slice(11, 16) : (b.time || '');
  b.guests = Math.max(0, Math.min(500, parseInt(a.covers, 10) || 0));
  if (a.notes != null) b.notes = clean(a.notes, 1200);
  b.eatapp = { id: r.id, ref: a.key || '', guest: guestId || null, channel: a.channel || '' };
  if (guest) { b.name = guest.name || b.name || 'Guest'; b.phone = guest.phone || b.phone || ''; b.email = guest.email || b.email || ''; b.customer = guest.key; }
  else b.name = b.name || 'Guest (details coming)';
  const status = /delete/.test(event) ? 'cancelled' : statusOf(a);
  const changed = !prev || prev.status !== status;
  b.status = status;
  if (changed) b.history = (b.history || []).concat({ at: now(), by: 'Eat App', status });
  if (guest && guest.key) await count(b, await store.get('customers', guest.key));
  await store.set('bookings', id, b);
  const who = b.name || 'a guest';
  if (!prev) await logIt('New booking from Eat App: ' + who + (b.date ? ', ' + b.date + ' ' + b.time : ''), id);
  else if (changed) await logIt('Eat App marked ' + who + ' as ' + status.replace('_', ' '), id);
}
async function logIt(text, ref) {
  await store.set('activity', store.id('a'), { at: now(), by: 'Eat App', type: 'booking', text, ref });
}

async function handleEatApp(req, res) {
  try {
    if (req.method !== 'POST') return reply(res, 405, { error: 'POST only' });
    if (!SECRET()) return reply(res, 503, { error: 'Not set up yet.' });
    const raw = await rawBody(req);
    // 401 and 422 tell Eat App not to retry: the message was refused on purpose.
    if (!signed(raw, req.headers['x-eatapp-signature'])) return reply(res, 401, { error: 'Bad signature.' });
    let ev; try { ev = JSON.parse(raw.toString('utf8')); } catch (e) { return reply(res, 422, { error: 'Not JSON.' }); }
    const meta = ev.meta || {}, data = ev.data || {};
    const age = Date.now() / 1000 - Number(meta.created_at || 0);
    if (!meta.created_at || age > MAX_AGE || age < -300) return reply(res, 422, { error: 'Too old.' });
    const rid = (data.attributes || {}).restaurant_id;
    if (RESTAURANT() && rid && rid !== RESTAURANT()) return reply(res, 422, { error: 'Another restaurant.' });
    // One event can come as a guest message and a reservation message with the same number.
    if ((await store.hit('ea-evt:' + meta.number + ':' + data.type, 7 * 86400)) > 1) return reply(res, 200, { ok: true, duplicate: true });
    if (data.type === 'guest') await saveGuest(data, meta.initiator);
    else if (data.type === 'reservation') await saveReservation(data, ev.included, String(meta.event || ''));
    return reply(res, 200, { ok: true });
  } catch (e) {
    console.error('eatapp webhook', e);
    return reply(res, e.status || 500, { error: 'Could not save.' });
  }
}

module.exports = { handleEatApp, statusOf, signed };
