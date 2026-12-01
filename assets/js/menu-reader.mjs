/* =========================================================================
   TALISMAN — menu reader
   Shows a menu PDF right inside the menu viewer, page by page, with zoom
   (buttons, Ctrl/⌘ + scroll, pinch) and search with highlighted matches.
   Loaded by talisman.js the first time a menu is opened.

   PDF.js is kept on the site itself (assets/vendor/pdfjs-<version>, copied
   from the pdfjs-dist package) so it works under the site's security rules.
   ========================================================================= */
import * as pdfjs from '/assets/vendor/pdfjs-4.10.38/pdf.min.mjs';

const BASE = '/assets/vendor/pdfjs-4.10.38/';
pdfjs.GlobalWorkerOptions.workerSrc = BASE + 'pdf.worker.min.mjs';

const ZOOM_MIN = 0.5, ZOOM_MAX = 4;
const docs = {};                 // url -> Promise<PDFDocumentProxy>
let active = null;               // the reader currently on screen

function load(url) {
  if (!docs[url]) {
    docs[url] = pdfjs.getDocument({ url, isEvalSupported: false, standardFontDataUrl: BASE + 'standard_fonts/' }).promise;
    docs[url].catch(() => { delete docs[url]; });
  }
  return docs[url];
}

// Letters only, lower case, accents and spacing ignored. The menus are set
// letter by letter ("T w i c e"), so spacing cannot be relied on.
function fold(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[\s ]+/g, ''); }

const ICON = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  minus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19.5h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
};

function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

/* show(stage, url, title) builds the reader inside the viewer's stage.
   Resolves once the first page is on screen; rejects if the PDF cannot be
   read, so the caller can fall back to page pictures or a plain link. */
export async function show(stage, url, title) {
  if (active) active.destroy();
  const root = el('div', 'pdfv');
  root.innerHTML =
    '<div class="pdfv__bar">' +
      '<form class="pdfv__search" role="search">' + ICON.search +
        '<input type="search" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="Search this menu" aria-label="Search this menu">' +
        '<span class="pdfv__count" aria-live="polite"></span>' +
        '<button type="button" class="pdfv__btn" data-prev aria-label="Previous match" disabled>' + ICON.up + '</button>' +
        '<button type="button" class="pdfv__btn" data-next aria-label="Next match" disabled>' + ICON.down + '</button>' +
      '</form>' +
      '<div class="pdfv__zoom">' +
        '<button type="button" class="pdfv__btn" data-out aria-label="Zoom out">' + ICON.minus + '</button>' +
        '<button type="button" class="pdfv__pct" data-fit aria-label="Fit the page to the window">100%</button>' +
        '<button type="button" class="pdfv__btn" data-in aria-label="Zoom in">' + ICON.plus + '</button>' +
        '<a class="pdfv__btn" data-dl aria-label="Download this menu" title="Download">' + ICON.download + '</a>' +
      '</div>' +
    '</div>' +
    '<div class="pdfv__scroll" tabindex="0" aria-label="' + (title || 'Menu').replace(/"/g, '&quot;') + '">' +
      '<div class="pdfv__pages"><p class="pdfv__loading">Opening the menu…</p></div>' +
    '</div>';
  stage.appendChild(root);
  const reader = new Reader(root, url, title);
  active = reader;
  try { await reader.open(); }
  catch (e) { reader.destroy(); throw e; }
  return reader;
}

class Reader {
  constructor(root, url, title) {
    this.root = root; this.url = url; this.title = title;
    this.scroller = root.querySelector('.pdfv__scroll');
    this.list = root.querySelector('.pdfv__pages');
    this.input = root.querySelector('input');
    this.count = root.querySelector('.pdfv__count');
    this.pct = root.querySelector('[data-fit]');
    this.zoom = 1; this.pages = []; this.matches = []; this.at = -1; this.dead = false;
    const dl = root.querySelector('[data-dl]');
    dl.href = url; dl.setAttribute('download', (title || 'menu').replace(/[^\w -]+/g, '').trim() + '.pdf');
  }

  async open() {
    this.doc = await load(this.url);
    if (this.dead) return;
    this.list.innerHTML = '';
    for (let n = 1; n <= this.doc.numPages; n++) {
      const page = await this.doc.getPage(n);
      if (this.dead) return;
      const base = page.getViewport({ scale: 1 });
      const box = el('div', 'pdfv__page');
      box.setAttribute('role', 'img');
      box.setAttribute('aria-label', (this.title || 'Menu') + ', page ' + n + ' of ' + this.doc.numPages);
      this.list.appendChild(box);
      this.pages.push({ n, page, base, box, canvas: null, text: null, textLayer: null, drawn: 0, task: null });
    }
    this.layout();
    this.observe();
    this.bind();
    await this.draw(this.pages[0]);
  }

  // Page width that fills the window, capped so text stays a readable size.
  fitScale() {
    const p = this.pages[0];
    const avail = Math.min(this.scroller.clientWidth - 24, 860);
    return Math.max(0.2, avail / p.base.width);
  }
  scale() { return this.fitScale() * this.zoom; }

  layout() {
    const s = this.scale();
    for (const p of this.pages) {
      p.box.style.width = Math.floor(p.base.width * s) + 'px';
      p.box.style.height = Math.floor(p.base.height * s) + 'px';
      p.box.style.setProperty('--scale-factor', s);
    }
    this.pct.textContent = Math.round(this.zoom * 100) + '%';
    this.root.querySelector('[data-out]').disabled = this.zoom <= ZOOM_MIN + 1e-3;
    this.root.querySelector('[data-in]').disabled = this.zoom >= ZOOM_MAX - 1e-3;
  }

  observe() {
    this.io = new IntersectionObserver(entries => {
      entries.forEach(e => { if (e.isIntersecting) this.draw(this.pages.find(p => p.box === e.target)); });
    }, { root: this.scroller, rootMargin: '400px 0px' });
    this.pages.forEach(p => this.io.observe(p.box));
  }

  // Draw one page at the current zoom: a sharp canvas plus an invisible text
  // layer on top, which is what search highlights and text selection use.
  async draw(p) {
    if (!p || this.dead) return;
    const s = this.scale();
    if (p.drawn === s) return;
    if (p.task) { p.task.cancel(); p.task = null; }
    p.drawn = s;
    const vp = p.page.getViewport({ scale: s });
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
    // Browsers refuse very large canvases; stay under ~16 million pixels.
    const k = Math.min(ratio, Math.sqrt(16e6 / (vp.width * vp.height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width * k); canvas.height = Math.floor(vp.height * k);
    canvas.className = 'pdfv__canvas';
    const task = p.page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, transform: k !== 1 ? [k, 0, 0, k, 0, 0] : null });
    p.task = task;
    try { await task.promise; } catch (e) { return; }
    if (p.task !== task || this.dead) return;
    p.task = null;
    if (p.canvas) p.canvas.replaceWith(canvas); else p.box.appendChild(canvas);
    p.canvas = canvas;

    if (!p.text) p.text = await p.page.getTextContent();
    const layer = el('div', 'textLayer');
    const tl = new pdfjs.TextLayer({ textContentSource: p.text, container: layer, viewport: vp });
    await tl.render();
    if (p.drawn !== s || this.dead) return;
    if (p.textLayer) p.textLayer.replaceWith(layer); else p.box.appendChild(layer);
    p.textLayer = layer; p.spans = tl.textDivs;
    this.paint(p);
  }

  setZoom(z, anchor) {
    z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    if (Math.abs(z - this.zoom) < 1e-3) return;
    // Keep the point under the fingers (or the middle of the view) in place.
    const sc = this.scroller, r = sc.getBoundingClientRect();
    const ax = anchor ? anchor.x - r.left : sc.clientWidth / 2, ay = anchor ? anchor.y - r.top : sc.clientHeight / 2;
    const fx = (sc.scrollLeft + ax) / sc.scrollWidth, fy = (sc.scrollTop + ay) / sc.scrollHeight;
    this.zoom = z;
    this.layout();
    sc.scrollLeft = fx * sc.scrollWidth - ax;
    sc.scrollTop = fy * sc.scrollHeight - ay;
    clearTimeout(this.redraw);
    this.redraw = setTimeout(() => this.pages.forEach(p => { const b = p.box.getBoundingClientRect(); if (b.bottom > r.top - 400 && b.top < r.bottom + 400) this.draw(p); else p.drawn = 0; }), 140);
  }

  bind() {
    const on = (t, ev, fn, opt) => { t.addEventListener(ev, fn, opt); (this.off = this.off || []).push(() => t.removeEventListener(ev, fn, opt)); };
    const steps = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
    on(this.root.querySelector('[data-in]'), 'click', () => this.setZoom(steps.find(x => x > this.zoom + 1e-3) || ZOOM_MAX));
    on(this.root.querySelector('[data-out]'), 'click', () => this.setZoom(steps.slice().reverse().find(x => x < this.zoom - 1e-3) || ZOOM_MIN));
    on(this.pct, 'click', () => this.setZoom(1));
    // Ctrl/⌘ + scroll, and trackpad pinch (which arrives as a ctrl wheel)
    on(this.scroller, 'wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.01), { x: e.clientX, y: e.clientY }); }, { passive: false });
    // Two-finger pinch on phones and tablets
    const pts = new Map(); let pinch = null;
    const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
    on(this.scroller, 'pointerdown', e => { if (e.pointerType !== 'touch') return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) pinch = { d: dist(), z: this.zoom }; });
    on(this.scroller, 'pointermove', e => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pinch && pts.size === 2) this.setZoom(pinch.z * dist() / pinch.d, mid()); });
    const up = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
    on(this.scroller, 'pointerup', up); on(this.scroller, 'pointercancel', up);
    // Search
    let t = null;
    on(this.input, 'input', () => { clearTimeout(t); t = setTimeout(() => this.search(this.input.value), 180); });
    on(this.root.querySelector('form'), 'submit', e => { e.preventDefault(); if (this.matches.length) this.go(this.at + 1); else this.search(this.input.value); });
    on(this.input, 'keydown', e => {
      if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); this.go(this.at - 1); }
      if (e.key === 'Escape' && this.input.value) { e.stopPropagation(); e.preventDefault(); this.input.value = ''; this.search(''); }
    });
    on(this.root.querySelector('[data-next]'), 'click', () => this.go(this.at + 1));
    on(this.root.querySelector('[data-prev]'), 'click', () => this.go(this.at - 1));
    // Ctrl/⌘ + F searches the menu while it is open; + and − zoom
    on(document, 'keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); this.input.focus(); this.input.select(); return; }
      if (e.target === this.input || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '+' || e.key === '=') { e.preventDefault(); this.root.querySelector('[data-in]').click(); }
      if (e.key === '-' || e.key === '_') { e.preventDefault(); this.root.querySelector('[data-out]').click(); }
    });
    let w = this.scroller.clientWidth;
    this.ro = new ResizeObserver(() => { if (Math.abs(this.scroller.clientWidth - w) < 2) return; w = this.scroller.clientWidth; this.layout(); this.pages.forEach(p => { p.drawn = 0; }); this.setZoom(this.zoom + 1e-6); });
    this.ro.observe(this.scroller);
  }

  async search(q) {
    const want = fold(q || '');
    this.matches = []; this.at = -1;
    if (want.length < 2) { this.count.textContent = ''; this.buttons(); this.pages.forEach(p => this.paint(p)); return; }
    for (const p of this.pages) {
      if (!p.text) p.text = await p.page.getTextContent();
      if (!p.index) { // folded page text, and which text piece each letter came from
        let s = ''; const from = [];
        p.text.items.forEach((it, i) => { if (it.str === undefined) return; const f = fold(it.str); s += f; for (let j = 0; j < f.length; j++) from.push(i); });
        p.index = { s, from };
      }
      let k = p.index.s.indexOf(want);
      while (k !== -1) {
        const items = new Set(); for (let j = k; j < k + want.length; j++) items.add(p.index.from[j]);
        this.matches.push({ p, items: [...items] });
        k = p.index.s.indexOf(want, k + want.length);
      }
    }
    if (fold(this.input.value || '') !== want) return; // a newer search started
    this.count.textContent = this.matches.length ? '' : 'No matches';
    this.pages.forEach(p => this.paint(p));
    if (this.matches.length) this.go(0); else this.buttons();
  }

  buttons() {
    const n = this.matches.length;
    this.root.querySelector('[data-prev]').disabled = n < 2;
    this.root.querySelector('[data-next]').disabled = n < 2;
    if (n) this.count.textContent = (this.at + 1) + ' of ' + n;
  }

  // Mark matches on a drawn page; the current one stands out.
  paint(p) {
    if (!p.spans) return;
    p.spans.forEach(s => s.classList.remove('is-hit', 'is-current'));
    this.matches.forEach((m, i) => {
      if (m.p !== p) return;
      m.items.forEach(ix => { const s = p.spans[ix]; if (s) s.classList.add('is-hit'); if (s && i === this.at) s.classList.add('is-current'); });
    });
  }

  async go(i) {
    const n = this.matches.length;
    if (!n) return;
    this.at = (i + n) % n;
    const m = this.matches[this.at];
    this.buttons();
    this.pages.forEach(p => this.paint(p));
    await this.draw(m.p);
    const span = m.p.spans && m.p.spans[m.items[0]];
    const sc = this.scroller;
    if (span) {
      const r = span.getBoundingClientRect(), b = sc.getBoundingClientRect();
      sc.scrollTo({ top: sc.scrollTop + r.top - b.top - sc.clientHeight / 3, left: sc.scrollLeft + r.left - b.left - sc.clientWidth / 3, behavior: 'smooth' });
    } else m.p.box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  destroy() {
    this.dead = true;
    if (this.io) this.io.disconnect();
    if (this.ro) this.ro.disconnect();
    (this.off || []).forEach(f => f());
    this.pages.forEach(p => { if (p.task) p.task.cancel(); p.page.cleanup(); });
    this.root.remove();
    if (active === this) active = null;
  }
}

export function close() { if (active) active.destroy(); }
