/* Website: page list, picture and video library, contact details and hours, menus. */
import { PAGE_LINKS } from './editor.js';
import { html, useState, useEffect, useRef, api, useApp, setState, load, toast, I, Empty, Skeleton, Modal, Drawer, Field, ago, num, shrinkImage, fresh, imgUrl, confirmBox, go, isVideo, uploadVideo, Thumb, videoSize } from './core.js';

const live = s => (s.me && s.me.setup.files_live ? 'Saved. The website updates in about a minute.' : 'Saved and live on your preview.');
// Where a library file is shown from: pictures live on the site, videos in the video store.
const fileSrc = f => /^https?:/.test(f.path) ? f.path : '/' + String(f.path).replace(/^\//, '');

/* ---------------- uploading ---------------- */
export async function uploadFiles(fileList, dir, onProgress) {
  const out = [];
  for (const file of fileList) {
    try {
      if (/^video\//.test(file.type) || isVideo(file.name)) {
        if (dir) throw new Error('Videos can only go in the picture and video library.');
        const path = await uploadVideo(file, pc => onProgress && onProgress(file.name, pc));
        out.push({ name: file.name, path, video: true });
        continue;
      }
      const img = await shrinkImage(file);
      const d = await api('media', { body: { name: img.name, data: img.data, dir } });
      if (/^data:image/.test(img.data)) fresh[d.file.path] = img.data;
      out.push(d.file);
    } catch (e) { toast(file.name + ': ' + e.message, true); }
  }
  if (out.length) toast(out.length === 1 ? 'Uploaded ' + out[0].name : 'Uploaded ' + out.length + ' files');
  return out;
}
function Dropzone({ dir, onDone, accept, label }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(null);
  const inp = useRef(null);
  const videos = !dir && !accept;
  async function take(files) { setBusy(true); setPct(null); const r = await uploadFiles([...files], dir, (n, p) => setPct(p)); setBusy(false); setPct(null); onDone(r); }
  return html`<div class=${'dropzone' + (over ? ' is-over' : '')} onClick=${() => !busy && inp.current.click()} onDragOver=${e => { e.preventDefault(); setOver(true); }} onDragLeave=${() => setOver(false)}
    onDrop=${e => { e.preventDefault(); setOver(false); if (!busy) take(e.dataTransfer.files); }} role="button" tabindex="0">
    <${I} n=${busy ? 'spinner-gap' : 'upload-simple'} /> ${busy ? (pct != null ? 'Uploading video… ' + pct + '%' : 'Uploading…') : label || (videos ? 'Drop pictures or videos here, or click to upload' : 'Drop pictures here or click to upload')}
    <div class="small faint" style="margin-top:4px">${accept === '.pdf' ? 'PDF, up to 5 MB' : videos ? 'Pictures: JPG, PNG or WebP, made smaller for the web automatically. Videos: MP4 plays everywhere (WebM also works), up to 200 MB. Keep them short.' : 'JPG, PNG or WebP. Large photos are made smaller for the web automatically.'}</div>
    <input type="file" ref=${inp} hidden multiple accept=${accept || (videos ? 'image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime' : 'image/jpeg,image/png,image/webp')} onChange=${e => take(e.target.files)} />
  </div>`;
}

/* ---------------- picture and video picker ---------------- */
export function MediaPicker({ onPick, onClose, dir }) {
  const [files, setFiles] = useState(null);
  const [sel, setSel] = useState(null);
  const [q, setQ] = useState('');
  const refresh = () => api('media', { params: { dir: dir || '' } }).then(d => setFiles(d.files.sort((a, b) => (b.modified || 0) - (a.modified || 0))));
  useEffect(() => { refresh(); }, []);
  const list = (files || []).filter(f => !/\.pdf$/i.test(f.name) && f.name.toLowerCase().includes(q.toLowerCase()));
  const word = dir ? 'picture' : 'picture or video';
  return html`<${Modal} title=${'Choose a ' + word} onClose=${onClose} width=${900}
    foot=${html`<span class="muted small">${sel ? sel.name : 'Click a ' + word + ' to choose it'}</span><button class="btn btn--primary" style="margin-left:auto" disabled=${!sel} onClick=${() => onPick(fileSrc(sel))}>Use this ${sel && sel.video ? 'video' : 'picture'}</button>`}>
    <${Dropzone} dir=${dir} onDone=${r => { refresh(); if (r[0]) setSel(r[0]); }} />
    <div class="input-icon"><${I} n="magnifying-glass" /><input class="input" placeholder="Search by file name" value=${q} onInput=${e => setQ(e.target.value)} /></div>
    ${!files ? html`<${Skeleton} rows=${3} />` : html`<div class="mediagrid">${list.map(f => html`<button class=${'mediaitem' + (f.video ? ' is-video' : '') + (sel && sel.path === f.path ? ' is-on' : '')} onClick=${() => setSel(f)} onDblClick=${() => onPick(fileSrc(f))}>
      <${Thumb} src=${fileSrc(f)} />${f.video && html`<i class="mediaitem__play"><${I} n="play" /></i>`}<span>${f.name}</span></button>`)}</div>`}
  </${Modal}>`;
}
export function ImageField({ label, value, onChange, noAlt, dir, focus, hint, mobile }) {
  const [open, setOpen] = useState(false); // false | 'main' | 'phone'
  const v = value || {};
  const vid = isVideo(v.src);
  const phone = v.mobile_src || v.src;
  const name = s => decodeURIComponent(String(s || '').split('?')[0].split('/').pop());
  return html`<div class=${'field' + (focus ? ' is-focus' : '')}><label>${label}</label>
    <div class="imgfield">${v.src ? html`<${Thumb} src=${v.src} />` : html`<span class="ph-box"><${I} n="image" /></span>`}
      <div class="grow"><div class="name ellipsis">${v.src ? (vid ? 'Video: ' : '') + decodeURIComponent(v.src.split('?')[0].split('/').pop()) : 'No picture'}</div>
        <div class="row" style="margin-top:6px;gap:6px"><button class="btn btn--xs" onClick=${() => setOpen('main')}><${I} n="swap" />${v.src ? 'Replace' : 'Choose'}</button>
        ${v.src && noAlt && html`<button class="btn btn--xs btn--ghost" onClick=${() => onChange(Object.assign({}, v, { src: '' }))}>Remove</button>`}</div></div></div>
    ${mobile && v.src && !vid && html`<div class="imgfield imgfield--phone"><${Thumb} src=${phone} />
      <div class="grow"><div class="small muted"><${I} n="device-mobile" /> On phones${v.mobile_src && v.mobile_src !== v.src ? '' : ': the same picture'}</div>
        ${v.mobile_src && v.mobile_src !== v.src && html`<div class="name ellipsis">${name(v.mobile_src)}</div>`}
        <div class="row" style="margin-top:6px;gap:6px"><button class="btn btn--xs" onClick=${() => setOpen('phone')}><${I} n="swap" />Choose a phone picture</button>
        ${v.mobile_src && v.mobile_src !== v.src && html`<button class="btn btn--xs btn--ghost" onClick=${() => onChange(Object.assign({}, v, { mobile_src: v.src }))}>Use the same</button>`}</div></div></div>`}
    ${!noAlt && html`<input class="input" placeholder=${vid ? 'Describe the video in a few words' : 'Describe the picture in a few words'} value=${v.alt || ''} onInput=${e => onChange(Object.assign({}, v, { alt: e.target.value }))} />
      <p class="hint">${vid ? 'Plays on its own without sound, on a loop. Visitors can unmute, pause or go full screen.' : hint || 'The description helps Google and people using screen readers.'}</p>`}
    ${open && html`<${MediaPicker} dir=${noAlt || open === 'phone' ? 'pictures' : dir} onClose=${() => setOpen(false)} onPick=${async src => {
      const which = open;
      setOpen(false);
      if (which === 'phone') return onChange(Object.assign({}, v, { mobile_src: src }));
      const next = Object.assign({}, v, { src }); delete next.width; delete next.height;
      if (mobile) next.mobile_src = src; // phones get the new picture too, unless one is chosen for them
      if (isVideo(src)) Object.assign(next, await videoSize(src));
      onChange(next);
    }} />`}
  </div>`;
}

/* ---------------- pages ---------------- */
export function Pages() {
  const s = useApp();
  useEffect(() => { load('pages', true); }, []);
  if (!s.pages) return html`<div class="card"><${Skeleton} rows=${4} /></div>`;
  return html`<div class="card"><div class="card__head"><h3><${I} n="browsers" />Pages</h3><span class="muted small">Click a page to edit its words, pictures and sections.</span></div>
    <div class="pagegrid">${s.pages.map(p => html`<button class="pagecard" onClick=${() => go('/edit/' + p.name)}>
      <div class="pagecard__thumb"><iframe src=${'/' + p.file} loading="lazy" tabindex="-1" title=${p.label}></iframe></div>
      <div class="pagecard__meta"><span class="grow"><b>${p.label}</b><br/><span class="small muted">/${p.file === 'index.html' ? '' : p.file}</span></span>
        ${p.draft ? html`<span class="pill pill--amber" title=${'Saved by ' + p.draft_by}>Draft · ${ago(p.draft_at)}</span>` : html`<span class="pill pill--green">Live</span>`}</div>
    </button>`)}</div></div>`;
}

/* ---------------- picture and video library ---------------- */
export function Media() {
  const [files, setFiles] = useState(null);
  const [sel, setSel] = useState(null);
  const [q, setQ] = useState('');
  const refresh = () => api('media').then(d => setFiles(d.files.sort((a, b) => (b.modified || 0) - (a.modified || 0))));
  useEffect(() => { refresh(); }, []);
  const list = (files || []).filter(f => f.name.toLowerCase().includes(q.toLowerCase()));
  const nv = (files || []).filter(f => f.video).length;
  async function del() {
    if (!(await confirmBox('Delete ' + sel.name + ' from the website?'))) return;
    try { await api('media', { method: 'DELETE', body: { path: sel.path } }); setSel(null); refresh(); toast('Deleted'); } catch (e) { toast(e.message, true); }
  }
  return html`<div class="card"><div class="toolbar">
      <div class="input-icon grow" style="max-width:340px"><${I} n="magnifying-glass" /><input class="input" placeholder="Search pictures and videos" value=${q} onInput=${e => setQ(e.target.value)} /></div>
      <span class="grow"></span><span class="muted small">${files ? num(files.length - nv) + ' pictures' + (nv ? ' · ' + num(nv) + (nv === 1 ? ' video' : ' videos') : '') : ''}</span></div>
    <div class="card__body stack"><${Dropzone} onDone=${refresh} />
      ${!files ? html`<${Skeleton} rows=${3} />` : html`<div class="mediagrid">${list.map(f => html`<button class=${'mediaitem' + (f.video ? ' is-video' : '')} onClick=${() => setSel(f)}><${Thumb} src=${fileSrc(f)} />${f.video && html`<i class="mediaitem__play"><${I} n="play" /></i>`}<span>${f.name}</span></button>`)}</div>`}
    </div></div>
    ${sel && html`<${Drawer} title=${sel.name} onClose=${() => setSel(null)} foot=${html`<button class="btn" onClick=${() => { navigator.clipboard.writeText(fileSrc(sel)); toast('Address copied'); }}><${I} n="copy" />Copy address</button>
      <button class="btn btn--ghost btn--danger" style="margin-left:auto" onClick=${del}><${I} n="trash" />Delete</button>`}>
      ${sel.video ? html`<video src=${fileSrc(sel)} controls muted playsinline style="width:100%;border-radius:12px;background:var(--sunken)"></video>` : html`<img src=${imgUrl(fileSrc(sel))} alt="" style="width:100%;border-radius:12px;background:var(--sunken)" />`}
      <dl class="kv"><dt>Address</dt><dd style="word-break:break-all">${fileSrc(sel)}</dd><dt>Size</dt><dd>${(sel.size / 1024 / 1024).toFixed(2)} MB</dd></dl>
      <p class="small muted">${sel.video ? 'Videos' : 'Pictures'} still used on a page cannot be deleted. Replace them on the page first.</p>
    </${Drawer}>`}`;
}

/* ---------------- contact details and opening hours ---------------- */
const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export function SiteSettings() {
  const s = useApp();
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('settings', { params: { file: 'site' } }).then(r => setD(r.data)); }, []);
  if (!d) return html`<div class="card"><${Skeleton} rows=${6} /></div>`;
  const up = k => e => setD(Object.assign({}, d, { [k]: e.target.value }));
  const setRow = (i, p) => setD(Object.assign({}, d, { hours: d.hours.map((r, j) => (j === i ? Object.assign({}, r, p) : r)) }));
  async function save() {
    setBusy(true);
    try { await api('settings', { params: { file: 'site' }, body: { data: d } }); toast(live(s)); } catch (e) { toast(e.message, true); }
    setBusy(false);
  }
  return html`<div class="dash-2" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)">
    <div class="card"><div class="card__head"><h3><${I} n="address-book" />Contact details</h3></div><div class="card__body stack">
      <p class="muted small">These appear in the footer, the contact section, the thank-you page and the details Google shows.</p>
      <div class="grid-2"><${Field} label="Phone number" hint="As guests should see it"><input class="input" value=${d.phone} onInput=${up('phone')} /></${Field}>
      <${Field} label="Email"><input class="input" type="email" value=${d.email} onInput=${up('email')} /></${Field}></div>
      <${Field} label="Address, first line"><input class="input" value=${d.address_line_1} onInput=${up('address_line_1')} /></${Field}>
      <${Field} label="Address, second line"><input class="input" value=${d.address_line_2} onInput=${up('address_line_2')} /></${Field}>
      <${Field} label="Instagram page"><input class="input" value=${d.instagram} onInput=${up('instagram')} /></${Field}>
      <${Field} label="Facebook page"><input class="input" value=${d.facebook} onInput=${up('facebook')} /></${Field}>
    </div></div>
    <div class="card"><div class="card__head"><h3><${I} n="clock" />Opening hours</h3></div><div class="card__body stack">
      ${d.hours.map((r, i) => html`<div class="hours-row" style="grid-template-columns:1fr">
        <div class="grid-2"><${Field} label="Shown as"><input class="input" value=${r.label} onInput=${e => setRow(i, { label: e.target.value })} /></${Field}>
          <div class="grid-2"><${Field} label="Opens"><input class="input" type="time" value=${r.opens} onInput=${e => setRow(i, { opens: e.target.value })} /></${Field}>
          <${Field} label="Closes"><input class="input" type="time" value=${r.closes} onInput=${e => setRow(i, { closes: e.target.value })} /></${Field}></div></div>
        <div class="row"><div class="chips grow">${WEEK.map(w => html`<button class=${'chip' + (r.days.includes(w) ? ' is-on' : '')} onClick=${() => setRow(i, { days: r.days.includes(w) ? r.days.filter(x => x !== w) : WEEK.filter(x => x === w || r.days.includes(x)) })}>${w.slice(0, 3)}</button>`)}</div>
          <button class="btn btn--ghost btn--sm btn--danger" onClick=${() => setD(Object.assign({}, d, { hours: d.hours.filter((_, j) => j !== i) }))} aria-label="Remove these hours"><${I} n="trash" /></button></div>
      </div>`)}
      <button class="btn btn--sm" style="justify-self:start" onClick=${() => setD(Object.assign({}, d, { hours: d.hours.concat({ label: '', days: [], opens: '10:00', closes: '22:00' }) }))}><${I} n="plus" />Add opening times</button>
      <${Field} label="Closed all day" hint="The booking form will not accept these days."><div class="chips">${WEEK.map(w => html`<button class=${'chip' + ((d.closed_days || []).includes(w) ? ' is-on' : '')} onClick=${() => setD(Object.assign({}, d, { closed_days: (d.closed_days || []).includes(w) ? d.closed_days.filter(x => x !== w) : WEEK.filter(x => x === w || (d.closed_days || []).includes(x)) }))}>${w}</button>`)}</div></${Field}>
    </div></div>
  </div>
  <div class="row"><span class="grow"></span><button class="btn btn--primary" onClick=${save} disabled=${busy}><${I} n="check" />${busy ? 'Saving…' : 'Save and publish'}</button></div>`;
}

/* ---------------- header menu and footer ---------------- */
const PAGES_HINT = 'Pick a page from the list, a part of a page (index.html#visit), a full web address, or tel:+254… / mailto:…';
const move = (arr, i, d) => { const a = arr.slice(); const j = i + d; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j], a[i]]; return a; };
function LinkRows({ rows, onChange, noun, allowSub, depth }) {
  const set = (i, p) => onChange(rows.map((r, j) => (j === i ? Object.assign({}, r, p) : r)));
  return html`<div class="stack" style="gap:10px">${rows.map((r, i) => html`<div class=${depth ? 'linkrow linkrow--sub' : 'linkrow'}>
    <div class="row" style="gap:8px;align-items:flex-end">
      <${Field} label=${depth ? 'Drop-down link text' : noun + ' text'}><input class="input" value=${r.label || ''} onInput=${e => set(i, { label: e.target.value })} /></${Field}>
      ${!(allowSub && (r.sub || []).length) && html`<${Field} label="Goes to"><input class="input" list="tal-links" value=${r.href || ''} placeholder="menu.html" onInput=${e => set(i, { href: e.target.value })} /></${Field}>`}
      <div class="row" style="gap:2px;padding-bottom:4px">
        <button class="btn btn--xs btn--ghost btn--icon" aria-label="Move up" disabled=${i === 0} onClick=${() => onChange(move(rows, i, -1))}><${I} n="arrow-up" /></button>
        <button class="btn btn--xs btn--ghost btn--icon" aria-label="Move down" disabled=${i === rows.length - 1} onClick=${() => onChange(move(rows, i, 1))}><${I} n="arrow-down" /></button>
        <button class="btn btn--xs btn--ghost btn--icon btn--danger" aria-label="Remove" onClick=${() => onChange(rows.filter((_, j) => j !== i))}><${I} n="trash" /></button></div></div>
    ${allowSub && html`<div style="margin:8px 0 0 18px">
      ${(r.sub || []).length ? html`<p class="small muted" style="margin:0 0 6px">Opens a drop-down with these links:</p>
        <${LinkRows} rows=${r.sub} depth=${1} noun="Link" onChange=${sub => set(i, { sub })} />` : ''}
      ${!(r.sub || []).length && html`<button class="btn btn--xs btn--ghost" onClick=${() => set(i, { sub: [{ label: '', href: '' }] })}><${I} n="plus" />Turn into a drop-down</button>`}</div>`}
  </div>`)}
  <button class="btn btn--sm" style="justify-self:start" onClick=${() => onChange(rows.concat({ label: '', href: '' }))}><${I} n="plus" />Add ${depth ? 'a drop-down link' : noun.toLowerCase()}</button></div>`;
}
export function HeaderFooter() {
  const s = useApp();
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('settings', { params: { file: 'site' } }).then(r => setD(r.data)); }, []);
  if (!d) return html`<div class="card"><${Skeleton} rows=${6} /></div>`;
  const h = d.header || {}, f = d.footer || {};
  const setH = p => setD(Object.assign({}, d, { header: Object.assign({}, h, p) }));
  const setF = p => setD(Object.assign({}, d, { footer: Object.assign({}, f, p) }));
  const btn = h.button || { label: '', href: '' };
  async function save() {
    const bad = (h.links || []).concat(...(h.links || []).map(l => l.sub || []), f.links || []).find(l => String(l.label || '').trim() && !(l.sub || []).length && !String(l.href || '').trim());
    if (bad) return toast('“' + bad.label + '” needs somewhere to go.', true);
    setBusy(true);
    try { await api('settings', { params: { file: 'site' }, body: { data: d } }); toast(live(s)); } catch (e) { toast(e.message, true); }
    setBusy(false);
  }
  return html`<datalist id="tal-links">${PAGE_LINKS.map(p => html`<option value=${p} />`)}</datalist>
  <div class="dash-2" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)">
    <div class="card"><div class="card__head"><h3><${I} n="list" />Menu bar (top of every page)</h3></div><div class="card__body stack">
      <p class="muted small">The links across the top of the site and in the phone menu. A link with drop-down links opens a small list instead of going to a page. ${PAGES_HINT}.</p>
      <${LinkRows} rows=${h.links || []} noun="Link" allowSub=${true} onChange=${links => setH({ links })} />
      <div class="group"><div class="group__head"><${I} n="cursor-click" />Button on the right</div><div class="group__body">
        <div class="grid-2"><${Field} label="Button text" hint="Leave empty to hide the button."><input class="input" value=${btn.label || ''} onInput=${e => setH({ button: Object.assign({}, btn, { label: e.target.value }) })} /></${Field}>
        <${Field} label="Goes to"><input class="input" list="tal-links" value=${btn.href || ''} onInput=${e => setH({ button: Object.assign({}, btn, { href: e.target.value }) })} /></${Field}></div></div></div>
      <${Field} label="Line at the bottom of the phone menu"><input class="input" value=${h.tagline || ''} onInput=${e => setH({ tagline: e.target.value })} /></${Field}>
    </div></div>
    <div class="card"><div class="card__head"><h3><${I} n="rows" />Footer (bottom of every page)</h3></div><div class="card__body stack">
      <p class="muted small">The address, phone, email, social links and hours in the footer come from <a href="#/site">Contact and hours</a>.</p>
      <div class="grid-2"><${Field} label="Address heading"><input class="input" value=${f.find_title || ''} onInput=${e => setF({ find_title: e.target.value })} /></${Field}>
        <${Field} label="Hours heading"><input class="input" value=${f.hours_title || ''} onInput=${e => setF({ hours_title: e.target.value })} /></${Field}></div>
      <${Field} label="Contact heading"><input class="input" value=${f.hello_title || ''} onInput=${e => setF({ hello_title: e.target.value })} /></${Field}>
      <${Field} label="Copyright line" hint="Shown after © and the current year."><input class="input" value=${f.copyright || ''} onInput=${e => setF({ copyright: e.target.value })} /></${Field}>
      <div class="field"><label>Links at the very bottom</label>
        <${LinkRows} rows=${f.links || []} noun="Link" onChange=${links => setF({ links })} /></div>
    </div></div>
  </div>
  <div class="row"><span class="grow"></span><button class="btn btn--primary" onClick=${save} disabled=${busy}><${I} n="check" />${busy ? 'Saving…' : 'Save and publish'}</button></div>`;
}

/* ---------------- menus ---------------- */
const TAB_NAMES = { main: 'Main Menu', breakfast: 'Breakfast', tea: 'Afternoon Tea', cocktails: 'Cocktails', wine: 'Wine', coffee: 'Coffee' };
const MENUS = [['main', 'Main menu'], ['breakfast', 'Breakfast'], ['tea', 'Afternoon tea'], ['coffee', 'Coffee'], ['wine', 'Wine list'], ['cocktails', 'Cocktails']];
export function Menus() {
  const s = useApp();
  const [d, setD] = useState(null);
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('settings', { params: { file: 'menus' } }).then(r => setD(r.data)); }, []);
  if (!d) return html`<div class="card"><${Skeleton} rows=${6} /></div>`;
  const setMenu = (k, p) => setD(Object.assign({}, d, { [k]: Object.assign({}, d[k], p) }));
  async function save() { setBusy(true); try { await api('settings', { params: { file: 'menus' }, body: { data: d } }); toast(live(s)); } catch (e) { toast(e.message, true); } setBusy(false); }
  async function pdf(k, file) { const r = await uploadFiles([file], 'menus'); if (r[0]) setMenu(k, { pdf: r[0].path }); }
  return html`<p class="muted">Each menu has a PDF guests can download, and a picture of each page that shows on the site.</p>
  <div class="pagegrid" style="padding:0;grid-template-columns:repeat(auto-fill,minmax(330px,1fr))">${MENUS.map(([k, label]) => {
    const m = d[k] || { pdf: '', pages: [] };
    return html`<div class="card"><div class="card__head"><h3><${I} n="book-open-text" />${label}</h3></div><div class="card__body stack">
      <${Field} label="Name on the menu tab" hint="The tab guests click to switch menus."><input class="input" value=${m.title || ''} placeholder=${TAB_NAMES[k]} onInput=${e => setMenu(k, { title: e.target.value })} /></${Field}>
      <div class="imgfield"><span class="ph-box"><${I} n="file-pdf" /></span><div class="grow"><div class="name ellipsis">${m.pdf ? m.pdf.split('/').pop() : 'No PDF'}</div>
        <div class="row" style="gap:6px;margin-top:6px">${m.pdf && html`<a class="btn btn--xs" href=${m.pdf} target="_blank" rel="noopener">Open</a>`}
        <label class="btn btn--xs"><${I} n="upload-simple" />Upload new PDF<input type="file" hidden accept="application/pdf" onChange=${e => e.target.files[0] && pdf(k, e.target.files[0])} /></label>
        ${m.pdf && html`<a class="btn btn--xs btn--ghost" target="_blank" rel="noopener" href=${'/api/admin?a=raw&path=' + encodeURIComponent(m.pdf.replace(/^\//, ''))}><${I} n="eye" />Preview</a>`}</div></div></div>
      <div class="field"><span class="label">Pages (${(m.pages || []).length})</span><div class="mediagrid" style="grid-template-columns:repeat(4,1fr);gap:8px">
        ${(m.pages || []).map((p, i) => html`<div class="mediaitem" style="aspect-ratio:3/4;cursor:default"><img src=${imgUrl(p.image)} alt="" />
          <span style="display:flex;gap:2px;justify-content:flex-end;padding:4px">
            ${i > 0 && html`<button class="btn btn--xs btn--icon" style="width:24px;height:24px" aria-label="Move earlier" onClick=${() => { const a = m.pages.slice(); [a[i - 1], a[i]] = [a[i], a[i - 1]]; setMenu(k, { pages: a }); }}><${I} n="arrow-left" /></button>`}
            <button class="btn btn--xs btn--icon" style="width:24px;height:24px" aria-label="Remove page" onClick=${() => setMenu(k, { pages: m.pages.filter((_, j) => j !== i) })}><${I} n="x" /></button></span></div>`)}
        <button class="mediaitem" style="aspect-ratio:3/4;display:grid;place-items:center;color:var(--muted);border:1.5px dashed var(--line-2)" onClick=${() => setPick(k)}><${I} n="plus" /></button>
      </div></div>
    </div></div>`;
  })}</div>
  <div class="row"><span class="grow"></span><button class="btn btn--primary" onClick=${save} disabled=${busy}><${I} n="check" />${busy ? 'Saving…' : 'Save and publish menus'}</button></div>
  ${pick && html`<${MediaPicker} dir="menu-pages" onClose=${() => setPick(null)} onPick=${src => { setMenu(pick, { pages: (d[pick].pages || []).concat({ image: src }) }); setPick(null); }} />`}`;
}
