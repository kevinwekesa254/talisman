/* The website's change log and undo.

   Every save in the admin is a commit with the editor's name, so the commit
   history already says who changed what, and when. This turns a commit into a
   readable list of changes, and undoes one by putting back what it changed,
   leaving later changes by other people in place. An undo is itself a saved
   change, so it shows in the log and can be undone too. */

const path = require('path');
const files = require('./files');

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const keyOf = e => isObj(e) ? (e.id || e.key || null) : null;
const keyed = (...arrs) => arrs.every(a => Array.isArray(a) && a.every(e => keyOf(e)));

/* ---------------------------------------------------------------- labels */
let lib = null, Sections = null;
function cms() {
  if (!lib) { lib = require('../tools/cms/lib'); Sections = require('../tools/cms/sections'); }
  return { lib, Sections };
}
const pretty = k => String(k).replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase());

function fileLabel(p) {
  const m = /^content\/pages\/([a-z0-9-]+)\.json$/.exec(p);
  if (m) { const pg = cms().lib.PAGES.find(x => x.name === m[1]); return (pg ? pg.label : pretty(m[1])) + ' page'; }
  if (p === 'content/site.json') return 'Contact details and hours';
  if (p === 'content/menus.json') return 'Menus';
  if (/^assets\/(img|menus|video)\//.test(p)) return /\.pdf$/i.test(p) ? 'Menu file ' + path.basename(p) : 'Picture ' + path.basename(p);
  return p;
}

// Section and field names from the page's own template, for "Home › Our story › Heading".
function namer(p) {
  const m = /^content\/pages\/([a-z0-9-]+)\.json$/.exec(p);
  const names = {};
  if (m) {
    try {
      const { lib } = cms();
      const pg = lib.PAGES.find(x => x.name === m[1]);
      if (pg) lib.readSchema(pg.file).sections.forEach(s => {
        names[s.key] = { label: s.label, fields: {} };
        s.fields.concat(s.lists, s.rich).forEach(f => { names[s.key].fields[f.key] = f.label; });
      });
    } catch (e) {}
  }
  return parts => {
    const out = [];
    let sec = null;
    parts.forEach((k, i) => {
      if (i === 0 && names[k]) { sec = names[k]; out.push(sec.label); }
      else if (i === 1 && sec && sec.fields[k]) out.push(sec.fields[k]);
      else if (typeof k === 'number') out.push('item ' + (k + 1));
      else out.push(k === 'seo' ? 'Search and sharing' : k === 'layout' ? 'Sections' : k === '_el' ? 'Elements' : k === 'added' && parts[i - 1] === '_el' ? 'added elements' : k === 'removed' && parts[i - 1] === '_el' ? 'removed parts' : pretty(k));
    });
    return out.join(' › ');
  };
}
function sectionName(e) {
  if (!isObj(e)) return 'a section';
  const { Sections } = cms();
  if (e.type) {
    const t = Sections.templates[e.type];
    const d = e.data || {};
    const words = String(d.heading || d.quote || d.title || '').replace(/[*\n]+/g, ' ').replace(/^[“”"'\s]+|[“”"'\s]+$/g, '').trim();
    return (t ? t.label : pretty(e.type)) + (words ? ' “' + words.slice(0, 50) + '”' : '');
  }
  return pretty(e.key || e.id);
}
function show(v) {
  if (v === undefined) return null;
  if (v === null) return '';
  if (typeof v === 'string') return v.length > 400 ? v.slice(0, 400) + '…' : v;
  if (typeof v !== 'object') return String(v);
  if (isObj(v) && typeof v.src === 'string') return v.src + (v.alt ? ' (' + v.alt + ')' : '');
  if (isObj(v) && 'label' in v && 'href' in v) return (v.label || '(no text)') + (v.href ? ' → ' + v.href : '');
  const s = JSON.stringify(v);
  return s.length > 400 ? s.slice(0, 400) + '…' : s;
}

/* ---------------------------------------------------------------- what changed */
function diff(a, b, parts, label, out, inLayout) {
  if (same(a, b)) return out;
  if (isObj(a) && isObj(b)) {
    new Set(Object.keys(a).concat(Object.keys(b))).forEach(k => diff(a[k], b[k], parts.concat(k), label, out, false));
    return out;
  }
  if (keyed(a, b) && (a.length || b.length)) {
    const ak = a.map(keyOf), bk = b.map(keyOf);
    const isLayout = parts[parts.length - 1] === 'layout';
    const name = e => isLayout ? sectionName(e) : 'an item';
    b.forEach(e => { if (!ak.includes(keyOf(e))) out.push({ where: label(parts), kind: 'added', text: 'Added ' + name(e), after: isLayout ? null : show(e) }); });
    a.forEach(e => { if (!bk.includes(keyOf(e))) out.push({ where: label(parts), kind: 'removed', text: 'Removed ' + name(e), before: isLayout ? null : show(e) }); });
    b.forEach(e => {
      const old = a.find(x => keyOf(x) === keyOf(e));
      if (!old || same(old, e)) return;
      const base = isLayout ? sectionName(e) : label(parts) + ' › ' + keyOf(e);
      if (isLayout && !!old.hidden !== !!e.hidden) out.push({ where: label(parts), kind: 'changed', text: (e.hidden ? 'Hid ' : 'Showed ') + sectionName(e) });
      const o2 = Object.assign({}, old), e2 = Object.assign({}, e); delete o2.hidden; delete e2.hidden;
      diff(o2, e2, [], p => base + (p.length ? ' › ' + p.filter(x => x !== 'data').map(x => typeof x === 'number' ? 'item ' + (x + 1) : pretty(x)).join(' › ') : ''), out, false);
    });
    const order = x => x.filter(k => ak.includes(k) && bk.includes(k)).join(',');
    if (order(ak) !== order(bk)) out.push({ where: label(parts), kind: 'moved', text: isLayout ? 'Changed the order of the sections' : 'Changed the order' });
    return out;
  }
  out.push({ where: label(parts), kind: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed', before: show(a), after: show(b) });
  return out;
}

/* ---------------------------------------------------------------- undo */
// Put back what one change did. `cur` is the file now; `before`/`after` are the
// file just before and just after that change. Things changed again since then
// are left alone and reported, unless `force` (then they go back too).
function revert(cur, before, after, parts, label, conflicts, force) {
  if (same(cur, after)) return before;           // nothing changed it since
  if (same(cur, before)) return cur;             // already back as it was
  if (isObj(cur) && isObj(before) && isObj(after)) {
    const res = Object.assign({}, cur);
    new Set(Object.keys(before).concat(Object.keys(after))).forEach(k => {
      if (same(before[k], after[k])) return;
      const v = revert(cur[k], before[k], after[k], parts.concat(k), label, conflicts, force);
      if (v === undefined) delete res[k]; else res[k] = v;
    });
    return res;
  }
  if (keyed(cur, before, after)) {
    let res = cur.slice();
    const bk = before.map(keyOf), ak = after.map(keyOf);
    // added by the change: take out
    after.filter(e => !bk.includes(keyOf(e))).forEach(e => {
      const i = res.findIndex(x => keyOf(x) === keyOf(e));
      if (i < 0) return;
      if (!same(res[i], e) && !force) { conflicts.push({ where: label(parts), text: sectionName(e) + ' was changed again after this, so it was kept.' }); return; }
      res.splice(i, 1);
    });
    // removed by the change: put back where it was
    before.filter(e => !ak.includes(keyOf(e))).forEach(e => {
      if (res.some(x => keyOf(x) === keyOf(e))) return;
      const at = before.indexOf(e);
      let pos = 0;
      for (let j = at - 1; j >= 0; j--) { const i = res.findIndex(x => keyOf(x) === keyOf(before[j])); if (i >= 0) { pos = i + 1; break; } }
      res.splice(pos, 0, e);
    });
    // changed by the change: undo inside it
    after.filter(e => bk.includes(keyOf(e))).forEach(e => {
      const old = before.find(x => keyOf(x) === keyOf(e));
      const i = res.findIndex(x => keyOf(x) === keyOf(e));
      if (i < 0 || same(old, e)) return;
      res[i] = revert(res[i], old, e, parts.concat(keyOf(e)), label, conflicts, force);
    });
    // order: back to the old order if nobody has reordered since
    const order = x => x.map(keyOf).filter(k => bk.includes(k) && ak.includes(k)).join(',');
    if (order(after) !== order(before) && order(cur) === order(after)) {
      const rank = k => { const i = bk.indexOf(k); return i < 0 ? 1e6 : i; };
      res = res.slice().sort((x, y) => rank(keyOf(x)) - rank(keyOf(y)));
    }
    return res;
  }
  // a single value someone has changed again since
  if (force) return before;
  conflicts.push({ where: label(parts), text: 'Changed again after this, so the newer version was kept.', now: show(cur) });
  return cur;
}

// Pages and settings that still show a file (it must not be deleted under them).
async function usedOn(p) {
  const { lib } = cms();
  const used = [];
  for (const pg of lib.PAGES) {
    const c = (await files.read('content/pages/' + pg.name + '.json')) || '';
    let t = ''; try { t = require('fs').readFileSync(path.join(lib.ROOT, pg.file), 'utf8'); } catch (e) {}
    if (c.includes(p) || t.includes(p)) used.push(pg.label);
  }
  if (((await files.read('content/menus.json')) || '').includes(p)) used.push('Menus');
  if (((await files.read('content/site.json')) || '').includes(p)) used.push('Contact and hours');
  return used;
}

/* ---------------------------------------------------------------- public */
const parse = t => { if (t == null) return undefined; try { return JSON.parse(t); } catch (e) { return undefined; } };
const editable = p => { try { files.check(p); return true; } catch (e) { return false; } };

async function list(page) {
  const items = await files.commits(page, 30);
  return items.map(c => ({ sha: c.sha, at: c.at, by: c.by, email: c.email, message: c.message, undo_of: (/^Undo: /.test(c.message) ? true : undefined) }));
}

async function detail(sha) {
  const c = await files.commit(sha);
  if (!c) return null;
  const out = { sha: c.sha, at: c.at, by: c.by, email: c.email, message: c.message, files: [], undoable: true, reason: '' };
  for (const f of c.files) {
    const entry = { path: f.path, label: fileLabel(f.path), status: f.status, changes: [] };
    if (!editable(f.path)) { out.undoable = false; out.reason = 'This change includes updates to the website’s code, which only your web developer can undo.'; entry.code = true; out.files.push(entry); continue; }
    if (/\.json$/.test(f.path)) {
      const a = parse(await files.readAt(f.path, c.parent)), b = parse(await files.readAt(f.path, c.sha));
      entry.changes = diff(a === undefined ? {} : a, b === undefined ? {} : b, [], namer(f.path), [], false);
    } else entry.changes = [{ where: entry.label, kind: f.status, text: f.status === 'added' ? 'Uploaded ' + path.basename(f.path) : f.status === 'removed' ? 'Deleted ' + path.basename(f.path) : 'Replaced ' + path.basename(f.path) }];
    out.files.push(entry);
  }
  if (!c.parent) { out.undoable = false; out.reason = 'This is the first version of the site.'; }
  return out;
}

// Work out (and, unless dry, save) the undo of one change.
async function undo(sha, user, opts) {
  const o = opts || {};
  const c = await files.commit(sha);
  if (!c) { const e = new Error('That change could not be found.'); e.status = 404; throw e; }
  if (!c.parent || c.files.some(f => !editable(f.path))) { const e = new Error('This change cannot be undone from the admin.'); e.status = 400; throw e; }
  const conflicts = [], writes = [];
  for (const f of c.files) {
    if (/\.json$/.test(f.path)) {
      const before = parse(await files.readAt(f.path, c.parent));
      const after = parse(await files.readAt(f.path, c.sha));
      const cur = parse(await files.read(f.path));
      if (before === undefined || cur === undefined) { conflicts.push({ where: fileLabel(f.path), text: 'This file has been added or removed since, so it was left as it is.' }); continue; }
      const next = revert(cur, before, after === undefined ? {} : after, [], namer(f.path), conflicts, !!o.force);
      if (!same(next, cur)) writes.push({ path: f.path, data: JSON.stringify(next, null, 2) + '\n' });
    } else if (f.status === 'added') {
      if (!(await files.read(f.path, true))) continue;
      const used = await usedOn(f.path);
      if (used.length) conflicts.push({ where: fileLabel(f.path), text: 'Still used on ' + used.join(', ') + ', so it was kept. Replace it there first.' });
      else writes.push({ path: f.path, remove: true });
    } else {
      const old = await files.readAt(f.path, c.parent, true);
      if (old) writes.push({ path: f.path, data: old });
    }
  }
  const result = { conflicts, changes: writes.map(w => ({ path: w.path, label: fileLabel(w.path), remove: !!w.remove })) };
  if (o.dry) return result;
  if (!writes.length) { const e = new Error(conflicts.length ? 'Everything in this change has been changed again since, so there is nothing to undo without “Undo anyway”.' : 'This change is already undone.'); e.status = 400; throw e; }
  const msg = 'Undo: ' + c.message.replace(/^Undo: /, '') + ' (' + user.name + ')';
  for (const w of writes) {
    if (w.remove) await files.remove(w.path, msg, user);
    else await files.write(w.path, w.data, msg, user);
  }
  return result;
}

module.exports = { list, detail, undo, diff, revert };
