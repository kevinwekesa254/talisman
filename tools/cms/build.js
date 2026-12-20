#!/usr/bin/env node
/* Builds the public site into dist/.

   1. Copies the site (pages, assets, robots, sitemap, admin) into dist/.
   2. Writes the saved content (content/*.json) into each page template.
   3. Adds the page-builder sections a page's `layout` lists (sections.js).

   renderPage(..., { edit: true }) keeps the editing marks and adds a content
   path to every editable element, for the admin's visual editor.

   `node tools/cms/build.js --init` creates any missing content files from the
   templates' current text, so the first build changes nothing on the page. */

const fs = require('fs');
const path = require('path');
const { marked } = require('marked');
const lib = require('./lib');
const { ROOT, CONTENT, PAGES, load, safeUrl, textToHtml, escapeHtml, escapeAttr, readSchema, readSeo, readJson } = lib;

/* Formatted text from the admin may only use plain formatting tags.
   Anything else (scripts, frames, styles, event handlers) is dropped, and
   links may only point to web pages, email or phone numbers. */
const RICH_TAGS = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'a', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'h5', 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'code', 'pre', 'span', 'small', 'sup', 'sub']);
const DROP_TAGS = 'script, style, iframe, frame, frameset, object, embed, link, meta, base, form, input, button, textarea, select, svg, math, template, noscript';
function cleanRich(html) {
  const $ = load('<div id="r">' + html + '</div>');
  const root = $('#r');
  root.find(DROP_TAGS).remove();
  root.find('*').each((i, el) => {
    const keep = RICH_TAGS.has(el.tagName.toLowerCase());
    const attrs = Object.keys(el.attribs || {});
    for (const a of attrs) if (!(keep && el.tagName === 'a' && (a === 'href' || a === 'title'))) $(el).removeAttr(a);
    if (el.tagName === 'a') {
      const h = safeUrl($(el).attr('href'));
      if (h) $(el).attr('href', h);
      if (/^https?:/i.test(h)) $(el).attr('rel', 'noopener noreferrer');
    }
    if (!keep) $(el).replaceWith($(el).contents());
  });
  return root.html();
}
const Sections = require('./sections');

const DIST = path.join(ROOT, 'dist');
const BASE = 'https://www.thetalismanrestaurant.com';
const args = process.argv.slice(2);
const INIT = args.includes('--init');

// What the templates say today. Site settings replace these wherever they appear.
const TEMPLATE_SITE = {
  phone: '+254 705 999 997',
  email: 'hello@thetalismanrestaurant.com',
  address_line_1: '320 Ngong Road, Karen',
  address_line_2: 'Nairobi, Kenya',
  instagram: 'https://www.instagram.com/talisman.nairobi/',
  facebook: 'https://www.facebook.com/talismanrestaurant'
};
const DEFAULT_SITE = Object.assign({}, TEMPLATE_SITE, {
  hours: [
    { label: 'Tuesday to Friday', days: ['Tuesday', 'Wednesday', 'Thursday', 'Friday'], opens: '11:00', closes: '22:00' },
    { label: 'Saturday', days: ['Saturday'], opens: '09:00', closes: '21:00' },
    { label: 'Sunday', days: ['Sunday'], opens: '09:30', closes: '21:00' }
  ],
  closed_days: ['Monday'],
  // Header menu and footer, shared by every page
  header: {
    links: [
      { label: 'Home', href: 'index.html' },
      { label: 'Menu', href: '', sub: [{ label: 'Food', href: 'menu.html' }, { label: 'Beverages', href: 'beverages.html' }] },
      { label: 'Art & Events', href: 'events.html' },
      { label: 'Our Story', href: 'our-story.html' }
    ],
    button: { label: 'Plan your visit', href: 'index.html#visit' },
    tagline: 'Ngong Road · Karen · Nairobi'
  },
  footer: {
    find_title: 'Find us',
    hours_title: 'Hours',
    hello_title: 'Say hello',
    copyright: 'The Talisman, Karen.',
    links: [{ label: 'Privacy Policy', href: 'privacy.html' }, { label: 'Terms of Use', href: 'terms.html' }]
  }
});
const MENU_TABS = {
  'menu.html': ['tab-main', 'tab-breakfast', 'tab-tea'],
  'beverages.html': ['tab-cocktails', 'tab-wine', 'tab-coffee']
};
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SKIP = new Set(['node_modules', 'dist', 'content', 'tools', 'api', 'server', 'hosting', '.github', '.node', '.data', '.env', '.env.local', '.git', '.vercel', 'Talisman Website Images',
  'package.json', 'package-lock.json', 'README.md', '.gitignore', 'vercel.json', '.DS_Store']);

/* ---------------------------------------------------------------- helpers */
function write(p, s) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); }
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    if (SKIP.has(name) || name.startsWith('__')) continue;
    if (from !== ROOT || !name.endsWith('.html')) {
      const a = path.join(from, name), b = path.join(to, name);
      const st = fs.statSync(a);
      if (st.isDirectory()) {
        // Raw camera folders stay out of the build (see .gitignore)
        if (/ Shoot /.test(name)) continue;
        copyDir(a, b);
      } else {
        // Only copy what changed, so rebuilds while editing stay quick.
        let same = false;
        try { const d = fs.statSync(b); same = d.size === st.size && d.mtimeMs >= st.mtimeMs; } catch (e) {}
        if (!same) fs.copyFileSync(a, b);
      }
    }
  }
}
function imageSize(src) {
  try {
    const { imageSize } = require('image-size');
    const file = path.join(ROOT, decodeURI(src.replace(/^\//, '').split('?')[0]));
    return imageSize(fs.readFileSync(file));
  } catch (e) { return null; }
}
function time12(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
  if (!m) return t || '';
  let h = +m[1]; const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12;
  return h + ':' + m[2] + ' ' + ap;
}
function plural(days) {
  const p = days.map(d => d + 's');
  return p.length > 1 ? p.slice(0, -1).join(', ') + ' and ' + p[p.length - 1] : p[0] || '';
}
function openRange(site) {
  const open = WEEK.filter(d => !(site.closed_days || []).includes(d));
  if (!open.length) return '';
  // Rotate the week so a closed day sits first, then a contiguous run reads "Tuesday to Sunday".
  const start = WEEK.findIndex((d, i) => open.includes(d) && !open.includes(WEEK[(i + 6) % 7]));
  const run = [];
  for (let i = 0; i < 7; i++) { const d = WEEK[(start + i) % 7]; if (open.includes(d)) run.push(d); else break; }
  if (run.length === open.length && run.length > 2) return run[0] + ' to ' + run[run.length - 1];
  return open.join(', ');
}

/* --------------------------------------------------------- default content */
function defaultsFor(page) {
  const schema = readSchema(page.file);
  const out = { seo: readSeo(schema.$) };
  const TurndownService = require('turndown');
  const td = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', emDelimiter: '*' });
  for (const s of schema.sections) {
    const v = {};
    s.fields.forEach(f => { v[f.key] = f.value; });
    s.lists.forEach(l => { v[l.key] = l.value; });
    s.rich.forEach(r => { v[r.key] = td.turndown(r.html).trim(); });
    out[s.key] = v;
  }
  return out;
}
function defaultMenus() {
  const out = {};
  for (const [file, ids] of Object.entries(MENU_TABS)) {
    const $ = load(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    ids.forEach(id => {
      const t = $('#' + id);
      out[id.replace('tab-', '')] = { pdf: t.attr('data-pdf'), pages: (t.attr('data-pages') || '').split(',').filter(Boolean).map(p => ({ image: p })) };
    });
  }
  return out;
}

/* ---------------------------------------------------------- apply content */
// Pictures are cached by browsers for a year, so each one gets a short
// fingerprint of its contents. Replacing a picture under the same name still
// shows the new one straight away.
const stamps = {};
function versioned(src) {
  if (!src || /^https?:/.test(src)) return src;
  const clean = src.split('?')[0];
  if (!(clean in stamps)) {
    try { stamps[clean] = require('crypto').createHash('sha1').update(fs.readFileSync(path.join(ROOT, decodeURI(clean.replace(/^\//, ''))))).digest('hex').slice(0, 8); }
    catch (e) { stamps[clean] = ''; }
  }
  return stamps[clean] ? clean + '?v=' + stamps[clean] : clean;
}
function swapPreload($, from, to) {
  $('link[rel="preload"][as="image"]').each((i, l) => { if ($(l).attr('href') === from) $(l).attr('href', to); });
}
// A picture field can hold a video instead: it plays on its own, silently and
// on a loop, with the player controls showing so guests can unmute or pause.
const isVideo = s => /\.(mp4|webm|mov)(\?|#|$)/i.test(String(s || ''));
const VIDEO_KEEP = /^(class|style|id|data-[a-z-]+)$/;
function applyVideo($, el, v, o) {
  const $el = $(el);
  const src = safeUrl(v.src);
  const $video = $('<video autoplay muted loop playsinline controls preload="metadata"></video>');
  for (const [k, val] of Object.entries(el.attribs || {})) if (VIDEO_KEEP.test(k)) $video.attr(k, val);
  $video.attr('src', o.edit ? src : versioned(src));
  $video.attr('aria-label', v.alt || 'Video');
  // Its shape: measured when it was chosen in the admin, else the picture it replaces.
  const w = Math.round(+v.width) || +$el.attr('width'), h = Math.round(+v.height) || +$el.attr('height');
  if (w > 0 && h > 0) {
    $video.attr('width', w).attr('height', h);
    $video.attr('style', (($video.attr('style') || '') + ';aspect-ratio:' + w + '/' + h).replace(/^;/, ''));
    const fig = $el.closest('figure'), st = fig.attr('style') || '';
    if (v.width && /--r:/.test(st)) fig.attr('style', st.replace(/--r:\s*[\d.]+/, '--r:' + (w / h).toFixed(4)));
  }
  const $pic = $el.parent('picture');
  const oldSrcs = [$el.attr('src')].concat($pic.length ? $pic.find('source[srcset]').map((i, s) => $(s).attr('srcset')).get() : []);
  $('link[rel="preload"][as="image"]').each((i, l) => { if (oldSrcs.includes($(l).attr('href'))) $(l).remove(); });
  ($pic.length ? $pic : $el).replaceWith($video);
}
function applyImage($, el, v, o) {
  if (v && isVideo(v.src) && safeUrl(v.src) !== '#') return applyVideo($, el, v, o);
  const $el = $(el);
  const old = $el.attr('src');
  const src = safeUrl(v.src) || old;
  const out = o.edit ? src : versioned(src);
  $el.attr('src', out);
  swapPreload($, old, out); // hero pictures are preloaded in <head>
  if (src !== old && !o.edit) {
    const dim = imageSize(src);
    if (dim) {
      $el.attr('width', dim.width).attr('height', dim.height);
      const fig = $el.closest('figure');
      const st = fig.attr('style') || '';
      if (/--r:/.test(st)) fig.attr('style', st.replace(/--r:\s*[\d.]+/, '--r:' + (dim.width / dim.height).toFixed(4)));
    }
  }
  $el.attr('alt', v.alt || '');
  const $source = $el.parent('picture').find('source[srcset]').first();
  if ($source.length) {
    const oldMob = $source.attr('srcset');
    const mob = o.edit ? (safeUrl(v.mobile_src) || src) : versioned(safeUrl(v.mobile_src) || src);
    $source.attr('srcset', mob);
    swapPreload($, oldMob, mob);
    if (!o.edit && $source.attr('width')) { // its shape, so phones do not reflow when it loads
      const dm = imageSize(safeUrl(v.mobile_src) || src);
      if (dm) $source.attr('width', dm.width).attr('height', dm.height);
    }
  }
}
function applyField($, el, type, v, o, pathName) {
  const $el = $(el);
  $el.attr('data-cms-path', pathName);
  if (v === undefined || v === null) return;
  if (type === 'image') return applyImage($, el, v, o);
  if (type === 'link') {
    if (typeof v === 'string') v = { label: v, href: '' }; // saved when this was a text-only button
    $el.html(textToHtml(v.label));
    if (v.href) {
      const u = safeUrl(v.href) || '#';
      $el.attr('href', u);
      // Other websites open in a new tab; pages of this site open in the same one.
      if (/^https?:/i.test(u)) $el.attr('target', '_blank').attr('rel', 'noopener');
      else $el.removeAttr('target').removeAttr('rel');
    }
    // A button with no text is left off the live page.
    if (!o.edit && !String(v.label || '').trim()) $el.remove();
    return;
  }
  if (type === 'label') return $el.html(escapeHtml(v));
  // A text field cleared in the admin leaves no empty gap on the live page (the editor keeps it, so it can be filled again).
  if (!o.edit && String(v).trim() === '') return $el.remove();
  $el.html(textToHtml(v));
}
function fieldType($el) { return $el.is('img') ? 'image' : $el.is('a') ? 'link' : $el.is('button') ? 'label' : 'text'; }

// Contact details and hours as saved from the admin, limited to what each field can hold.
function tidySite(site) {
  const s = Object.assign({}, site);
  const HHMM = /^\d{1,2}:\d{2}$/;
  s.closed_days = (Array.isArray(s.closed_days) ? s.closed_days : []).filter(d => DAYS.includes(d));
  s.hours = (Array.isArray(s.hours) ? s.hours : []).map(r => Object.assign({}, r, {
    days: (Array.isArray(r.days) ? r.days : []).filter(d => DAYS.includes(d)),
    opens: HHMM.test(r.opens || '') ? r.opens : '', closes: HHMM.test(r.closes || '') ? r.closes : ''
  }));
  s.email = /^[^\s@<>"']+@[^\s@<>"']+$/.test(s.email || '') ? s.email : '';
  s.phone = String(s.phone || '').replace(/[^\d+()\s-]/g, '');
  for (const k of ['instagram', 'facebook']) s[k] = /^https:\/\//i.test(s[k] || '') ? s[k] : '';
  return s;
}

/* Header menu, phone menu and footer from Site settings, the same on every page.
   Addresses are written the way each page needs them: "#visit" on the home
   page for "index.html#visit", and from the site root on the 404 page. */
function applyChrome($, site, page) {
  const h = site.header || {}, f = site.footer || {};
  const file = page.file;
  const href = u => {
    let s = safeUrl(u) || '#';
    if (file === 'index.html' && /^index\.html#/.test(s)) s = s.slice(10);
    if (file === '404.html' && !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(s)) s = '/' + s;
    return s;
  };
  const isHere = u => String(u || '').replace(/^\//, '') === file;
  const attrs = u => ' href="' + escapeAttr(href(u)) + '"' + (/^https?:/i.test(safeUrl(u)) ? ' target="_blank" rel="noopener"' : '') + (isHere(u) ? ' aria-current="page"' : '');
  const txt = s => escapeHtml(String(s || ''));
  const links = (Array.isArray(h.links) ? h.links : []).filter(l => l && String(l.label || '').trim());
  const subs = l => (Array.isArray(l.sub) ? l.sub : []).filter(x => x && String(x.label || '').trim());
  const caret = '<svg viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M1 1.5L6 6.5l5-5"/></svg>';
  if (links.length) {
    $('nav.nav__links').html('\n' + links.map(l => subs(l).length
      ? '      <div class="nav__group" data-nav-group="">\n        <button class="nav__link--sub" type="button" aria-expanded="false" aria-haspopup="true" data-nav-toggle="">\n          ' + txt(l.label) + '\n          ' + caret + '\n        </button>\n        <div class="nav__sub" data-nav-sub="">\n' +
        subs(l).map(x => '          <a' + attrs(x.href) + '>' + txt(x.label) + '</a>\n').join('') + '        </div>\n      </div>\n'
      : '      <a class="nav__link"' + attrs(l.href) + '>' + txt(l.label) + '</a>\n').join('') + '    ');
    const btn = h.button && String(h.button.label || '').trim() ? h.button : null;
    $('nav.nav-sheet__links').html('\n' + links.map(l => subs(l).length
      ? '    <span class="nav-sheet__link nav-sheet__link--label">' + txt(l.label) + '</span>\n    <div class="nav-sheet__sub">\n' + subs(l).map(x => '      <a' + attrs(x.href) + '>' + txt(x.label) + '</a>\n').join('') + '    </div>\n'
      : '    <a class="nav-sheet__link"' + attrs(l.href) + '>' + txt(l.label) + '</a>\n').join('') +
      (btn ? '    <a class="nav-sheet__link"' + attrs(btn.href) + '><em>' + txt(btn.label) + '</em></a>\n' : '') + '  ');
  }
  if (h.button) {
    if (String(h.button.label || '').trim()) {
      $('a.nav__cta').each((i, el) => {
        $(el).attr('href', href(h.button.href)).html(txt(h.button.label));
        if (/^https?:/i.test(safeUrl(h.button.href))) $(el).attr('target', '_blank').attr('rel', 'noopener');
      });
    } else $('a.nav__cta').remove();
  }
  if (typeof h.tagline === 'string') $('.nav-sheet__foot .eyebrow').html(txt(h.tagline));
  const titles = $('.site-footer__title');
  ['find_title', 'hours_title', 'hello_title'].forEach((k, i) => { if (typeof f[k] === 'string' && titles[i]) $(titles[i]).html(txt(f[k])); });
  if (typeof f.copyright === 'string') $('.site-footer__bottom > span').first().html('&copy; <span data-year="">' + new Date().getFullYear() + '</span> ' + txt(f.copyright));
  if (Array.isArray(f.links)) $('nav.site-footer__legal').html(f.links.filter(l => l && String(l.label || '').trim()).map(l => '<a' + attrs(l.href) + '>' + txt(l.label) + '</a>').join(''));
}

// The security policy in vercel.json only lets inline scripts run if their fingerprint is listed.
// If an inline <script> in a page changes, the build stops and says what to put there.
function checkInlineScripts() {
  const policy = JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).headers);
  const missing = new Set();
  for (const f of fs.readdirSync(DIST).filter(f => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(DIST, f), 'utf8');
    const re = /<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/g;
    let m;
    while ((m = re.exec(html))) {
      const h = "'sha256-" + require('crypto').createHash('sha256').update(m[1]).digest('base64') + "'";
      if (!policy.includes(h)) missing.add(h + ' (' + f + ')');
    }
  }
  if (missing.size) throw new Error('An inline script changed. Add its fingerprint to script-src in vercel.json (both Content-Security-Policy headers), or the browser will block it:\n  ' + [...missing].join('\n  '));
}

function renderPage(page, content, site, menus, opts) {
  site = tidySite(site);
  const o = opts || {};
  const $ = load(fs.readFileSync(path.join(ROOT, page.file), 'utf8'));
  const sections = content || {};

  $('[data-cms-section]').each((i, sec) => {
    const key = $(sec).attr('data-cms-section');
    if (o.edit) $(sec).attr('data-cms-sec', key).attr('data-cms-sec-label', $(sec).attr('data-cms-label') || key);
    const data = sections[key] || {};
    // Lists first: rebuild their items from the first item as a pattern.
    $(sec).find('[data-cms-list]').each((j, list) => {
      const lkey = $(list).attr('data-cms-list');
      $(list).attr('data-cms-path', key + '.' + lkey);
      let rows = data[lkey];
      if (!Array.isArray(rows)) { if (!o.edit) return; rows = null; }
      const pattern = $(list).children().first().clone();
      if (rows) $(list).empty();
      (rows || $(list).children().toArray().map(() => ({}))).forEach((row, n) => {
        const item = rows ? pattern.clone() : $($(list).children()[n]);
        item.find('[data-cms]').addBack('[data-cms]').each((k, el) => applyField($, el, fieldType($(el)), row[$(el).attr('data-cms')], o, key + '.' + lkey + '.' + n + '.' + $(el).attr('data-cms')));
        if (rows && !o.edit && item.is('a[data-cms]') && !item.text().trim()) return; // an empty button
        if (rows) $(list).append(item);
      });
    });
    $(sec).find('[data-cms]').each((j, el) => {
      if ($(el).closest('[data-cms-list]').length) return;
      applyField($, el, fieldType($(el)), data[$(el).attr('data-cms')], o, key + '.' + $(el).attr('data-cms'));
    });
    $(sec).find('[data-cms-rich]').each((j, el) => {
      $(el).attr('data-cms-path', key + '.' + $(el).attr('data-cms-rich'));
      const md = data[$(el).attr('data-cms-rich')];
      if (typeof md === 'string') $(el).html('\n' + cleanRich(marked.parse(md)) + '\n');
    });
    applyElements($, $(sec), key, data, o);
  });

  applyLayout($, content, o);
  applyChrome($, site, page);

  // Menus (PDF + page pictures behind each tab)
  (MENU_TABS[page.file] || []).forEach(id => {
    const m = menus[id.replace('tab-', '')];
    if (!m) return;
    if (m.pdf) $('#' + id).attr('data-pdf', m.pdf);
    if (m.title && String(m.title).trim()) $('#' + id).html(escapeHtml(String(m.title).trim())).attr('data-title', String(m.title).trim());
    if (m.pages) $('#' + id).attr('data-pages', m.pages.map(p => p.image).filter(Boolean).join(','));
  });

  // Opening hours
  const rows = site.hours || [];
  const closed = site.closed_days || [];
  $('[data-cms-site="hours_footer"]').html(
    rows.map(r => escapeHtml(r.label) + ': ' + time12(r.opens) + ' to ' + time12(r.closes)).join('<br>') +
    (closed.length ? '<br><span style="opacity:.6">Closed ' + plural(closed) + '</span>' : ''));
  $('[data-cms-site="hours_grid"]').html('\n' +
    rows.map(r => '              <span>' + escapeHtml(r.label) + '</span><span>' + time12(r.opens) + ' to ' + time12(r.closes) + '</span>\n').join('') +
    closed.map(d => '              <span>' + d + '</span><span>Closed</span>\n').join('') + '            ');
  $('[data-cms-site="hours_inline"]').html(
    rows.map(r => escapeHtml(r.label) + ', ' + time12(r.opens) + ' to ' + time12(r.closes)).join(' &middot; ') +
    (closed.length ? ' &middot; Closed ' + plural(closed) : ''));
  const range = openRange(site);
  $('[data-cms-site="closed_note"]').html(escapeHtml((range ? range + '. ' : '') + (closed.length ? 'We are closed on ' + plural(closed) + '.' : '')));
  $('input[data-closed-days]').each((i, el) => {
    $(el).attr('data-closed-days', closed.map(d => DAYS.indexOf(d)).filter(n => n >= 0).join(','));
    $(el).attr('data-closed-message', 'We are closed on ' + plural(closed) + '.' + (range ? ' Please choose ' + range + '.' : ''));
  });

  // Search and sharing
  const seo = (content && content.seo) || {};
  const abs = p => (/^https?:/.test(p) ? p : BASE + '/' + String(p).replace(/^\//, ''));
  if (seo.title) {
    $('title').html(escapeHtml(seo.title));
    $('meta[property="og:title"], meta[name="twitter:title"]').attr('content', seo.title);
  }
  if (seo.description) $('meta[name="description"], meta[property="og:description"], meta[name="twitter:description"]').attr('content', seo.description);
  if (seo.image) $('meta[property="og:image"], meta[name="twitter:image"]').attr('content', abs(safeUrl(seo.image)));
  if (typeof seo.noindex === 'boolean') $('meta[name="robots"]').attr('content', seo.noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large');

  // Structured data for search engines
  $('script[type="application/ld+json"]').each((i, s) => {
    let data; try { data = JSON.parse($(s).html()); } catch (e) { return; }
    const list = Array.isArray(data) ? data : [data];
    list.forEach(d => {
      if (d['@type'] === 'WebPage') { if (seo.title) d.name = seo.title; if (seo.description) d.description = seo.description; }
      if (d['@type'] === 'Restaurant') {
        d.telephone = site.phone.replace(/[^\d+]/g, '');
        d.email = site.email;
        d.sameAs = [site.instagram, site.facebook].filter(Boolean);
        d.openingHoursSpecification = rows.map(r => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: r.days, opens: r.opens, closes: r.closes }));
      }
      if (d['@type'] === 'WebSite' && seo.description) d.description = seo.description;
    });
    // \u003c keeps a "</script>" typed into a field from ending this block early.
    $(s).html(JSON.stringify(data).replace(/</g, '\\u003c'));
  });

  // Editing marks are for the editor only
  if (o.edit) {
    $('head').prepend('<base href="/">');
    // The preview is shown from /admin/, so make page addresses absolute.
    const rel = v => v && !/^([a-z]+:|\/|#)/i.test(v);
    $('[src], [href], [srcset]').each((i, el) => {
      for (const a of ['src', 'href']) { const v = $(el).attr(a); if (rel(v)) $(el).attr(a, '/' + v); }
      const ss = $(el).attr('srcset');
      if (ss) $(el).attr('srcset', ss.split(',').map(p => { const t = p.trim(); return rel(t) ? '/' + t : t; }).join(', '));
    });
    $('body').append('<script src="/admin/frame.js"></script>');
  } else {
    $('*').each((i, el) => {
      for (const a of Object.keys(el.attribs || {})) if (a.startsWith('data-cms')) $(el).removeAttr(a);
    });
  }

  // Contact details and links that appear on every page
  let html = $.html();
  const swap = (from, to) => { if (from && to && from !== to) html = html.split(from).join(to); };
  const telOf = p => 'tel:' + String(p).replace(/[^\d+]/g, '');
  swap(telOf(TEMPLATE_SITE.phone), telOf(site.phone));
  swap(TEMPLATE_SITE.phone, escapeHtml(site.phone));
  swap('mailto:' + TEMPLATE_SITE.email, 'mailto:' + escapeAttr(site.email));
  swap(TEMPLATE_SITE.email, escapeHtml(site.email));
  swap(TEMPLATE_SITE.instagram, escapeAttr(site.instagram));
  swap(TEMPLATE_SITE.facebook, escapeAttr(site.facebook));
  swap(TEMPLATE_SITE.address_line_1 + '<br>' + TEMPLATE_SITE.address_line_2, escapeHtml(site.address_line_1) + '<br>' + escapeHtml(site.address_line_2));
  // Stylesheet and script: stamp with a fingerprint of their contents, so a
  // change reaches visitors at once instead of waiting for their saved copy to expire.
  html = html.replace(/((?:href|src)=["'])\/?(assets\/(?:css|js)\/[a-z0-9._-]+\.(?:css|js))(?:\?v=[^"']*)?(["'])/gi,
    (m, a, file, b) => { const v = versioned('/' + file); return a + (file.startsWith('/') ? '' : (m.includes('="/') || m.includes("='/") ? '/' : '')) + v.replace(/^\//, '') + b; });
  return html;
}

/* ------------------------------------------- elements added or removed
   A section's content can hold `_el`: { removed: [field keys], added: [elements] }.
   Added elements (Sections.elements) go straight after the field named in their
   `after`, or at the end of the section. Removed fields are left off the live
   page; the editor shows them faded so they can be put back. */
function applyElements($, $sec, prefix, data, o) {
  const E = data && data._el;
  if (!E || typeof E !== 'object') return;
  const find = k => { const t = $sec.find('[data-cms-path="' + prefix + '.' + k + '"]').first(); return t.length ? t : null; };
  // The element plus any wrapper that holds nothing else (a figure round a picture, a paragraph round a button).
  const outer = $t => {
    let t = $t;
    for (;;) {
      const p = t.parent();
      if (!p.length || p.is('main, body, section, [data-cms-section], [data-cms-list], [data-cms-path], .wrap') || p.hasClass('wrap')) break;
      if (p.children().length !== 1 || p.contents().filter((i, n) => n.type === 'text' && n.data.trim()).length) break;
      t = p;
    }
    return t;
  };
  const added = Array.isArray(E.added) ? E.added : [];
  const groups = new Map();
  added.forEach((a, i) => { if (a && Sections.elements[a.type]) { const k = a.after || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push([a, i]); } });
  const ctx = { edit: !!o.edit, src: o.edit ? null : versioned };
  for (const [after, list] of groups) {
    let cursor = after ? find(after) : null;
    if (cursor) cursor = outer(cursor);
    for (const [a, i] of list) {
      const h = Sections.renderElement(a, prefix + '._el.added.' + i, ctx);
      if (!h) continue;
      const $n = $(h);
      if (cursor) cursor.after($n);
      else { const w = $sec.find('.wrap').first(); (w.length ? w : $sec).append($n); }
      cursor = $n;
    }
  }
  (Array.isArray(E.removed) ? E.removed : []).forEach(k => {
    const t = find(String(k));
    if (!t) return;
    const target = outer(t);
    if (o.edit) target.attr('data-cms-removed', ''); else target.remove();
  });
}

/* ------------------------------------------------- page-builder sections */
// Reorders, hides and adds sections inside <main> from content.layout.
// Anything in <main> that isn't a section travels with the section before it.
function applyLayout($, content, o) {
  const layout = content && Array.isArray(content.layout) ? content.layout : null;
  if (!layout) return;
  const main = $('main').first();
  const groups = [];
  let cur = null;
  main.contents().each((i, node) => {
    const key = node.type === 'tag' ? $(node).attr('data-cms-section') : null;
    if (key) { cur = { key, nodes: [node] }; groups.push(cur); }
    else if (cur) cur.nodes.push(node);
    else groups.push({ key: null, nodes: [node] });
  });
  const byKey = {};
  groups.forEach(g => { if (g.key) byKey[g.key] = g; });
  const ctx = { edit: !!o.edit, anchors: true, src: o.edit ? null : versioned };
  const out = groups.filter(g => !g.key).map(g => ({ g }));  // leading whitespace etc.
  const seen = new Set();
  layout.forEach(entry => {
    if (entry && entry.key && byKey[entry.key] && !seen.has(entry.key)) {
      seen.add(entry.key);
      if (entry.hidden) {
        if (o.edit) { $(byKey[entry.key].nodes[0]).attr('data-cms-hidden', ''); out.push({ g: byKey[entry.key] }); }
        return;
      }
      out.push({ g: byKey[entry.key] });
    } else if (entry && entry.type && Sections.templates[entry.type]) {
      if (entry.hidden && !o.edit) return;
      let html = Sections.render(entry, ctx);
      if (entry.data && entry.data._el) {
        const frag = $('<div></div>').html(html);
        applyElements($, frag.children().first(), '@' + entry.id, entry.data, o);
        html = frag.html();
      }
      if (entry.hidden) html = html.replace(/^<section /, '<section data-cms-hidden ');
      out.push({ html });
    }
  });
  // Sections added to a template after the layout was saved: keep them after
  // the section that comes before them in the template.
  groups.forEach((g, i) => {
    if (!g.key || seen.has(g.key)) return;
    let at = out.length;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.findIndex(x => x.g === groups[j]);
      if (k >= 0) { at = k + 1; break; }
    }
    out.splice(at, 0, { g });
  });
  main.empty();
  out.forEach(x => {
    if (x.html) main.append('\n' + x.html + '\n');
    else x.g.nodes.forEach(n => main.append(n));
  });
}

/* -------------------------------------------------------------------- run */
function build() {
  const t0 = Date.now();
  fs.mkdirSync(path.join(CONTENT, 'pages'), { recursive: true });
  const sitePath = path.join(CONTENT, 'site.json');
  const menusPath = path.join(CONTENT, 'menus.json');
  if (INIT && !fs.existsSync(sitePath)) write(sitePath, JSON.stringify(DEFAULT_SITE, null, 2) + '\n');
  if (INIT && !fs.existsSync(menusPath)) write(menusPath, JSON.stringify(defaultMenus(), null, 2) + '\n');
  const site = Object.assign({}, DEFAULT_SITE, readJson(sitePath, {}));
  const menus = readJson(menusPath, defaultMenus());

  copyDir(ROOT, DIST);

  for (const page of PAGES) {
    const cPath = path.join(CONTENT, 'pages', page.name + '.json');
    if (INIT && !fs.existsSync(cPath)) write(cPath, JSON.stringify(defaultsFor(page), null, 2) + '\n');
    const content = readJson(cPath, null);
    write(path.join(DIST, page.file), renderPage(page, content, site, menus));
  }
  // The admin uses the same section templates for its library and preview.
  fs.copyFileSync(path.join(__dirname, 'sections.js'), path.join(DIST, 'admin', 'sections.js'));
  checkInlineScripts();
  console.log('Built ' + PAGES.length + ' pages into dist/ in ' + (Date.now() - t0) + ' ms');
}

if (require.main === module) build();
function loadSite() { return Object.assign({}, DEFAULT_SITE, readJson(path.join(CONTENT, 'site.json'), {})); }
function loadMenus() { return readJson(path.join(CONTENT, 'menus.json'), null) || defaultMenus(); }

module.exports = { build, renderPage, loadSite, loadMenus, DEFAULT_SITE, TEMPLATE_SITE };
