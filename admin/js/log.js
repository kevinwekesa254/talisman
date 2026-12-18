/* Change log: who changed what on the website and when, with undo. Admins only. */
import { html, useState, useEffect, useMemo, api, toast, I, Avatar, Empty, Skeleton, Drawer, Modal, ago } from './core.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function stamp(iso) {
  const d = new Date(iso);
  const h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
  return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + ', ' + (h % 12 || 12) + ':' + m + (h < 12 ? ' am' : ' pm');
}
// "Update Home page (Jane Doe)" -> "Updated the Home page"
function what(msg) {
  const m = String(msg || '').replace(/\s*\([^)]*\)\s*$/, '');
  return m.replace(/^Update (.*) page$/, 'Updated the $1 page').replace(/^Update contact details and hours$/, 'Updated contact details and hours')
    .replace(/^Update menus$/, 'Updated the menus').replace(/^Upload /, 'Uploaded ').replace(/^Delete /, 'Deleted ');
}
const KIND = { added: ['plus-circle', 'pill--green', 'Added'], removed: ['minus-circle', 'pill--red', 'Removed'], changed: ['pencil-simple', '', 'Changed'], modified: ['pencil-simple', '', 'Changed'], moved: ['arrows-down-up', '', 'Moved'] };

export function ChangeLog() {
  const [tab, setTab] = useState('site');
  return html`<div class="card"><div class="card__head"><h3><${I} n="clock-counter-clockwise" />Change log</h3>
      <div class="seg" role="tablist">
        <button role="tab" class=${tab === 'site' ? 'is-on' : ''} aria-selected=${tab === 'site'} onClick=${() => setTab('site')}>Website changes</button>
        <button role="tab" class=${tab === 'other' ? 'is-on' : ''} aria-selected=${tab === 'other'} onClick=${() => setTab('other')}>Bookings and team</button>
      </div></div>
    ${tab === 'site' ? html`<${SiteChanges} />` : html`<${OtherActivity} />`}
  </div>`;
}

function SiteChanges() {
  const [items, setItems] = useState(null);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(true);
  const [who, setWho] = useState('');
  const [open, setOpen] = useState(null);
  async function fetchPage(n, reset) {
    try {
      const d = await api('history', { params: { page: n } });
      setItems(prev => (reset ? [] : prev || []).concat(d.changes));
      setMore(d.changes.length === 30); setPage(n);
    } catch (e) { toast(e.message, true); setItems(prev => prev || []); }
  }
  useEffect(() => { fetchPage(1, true); }, []);
  const people = useMemo(() => Array.from(new Set((items || []).map(c => c.by))).sort(), [items]);
  const list = (items || []).filter(c => !who || c.by === who);
  return html`<div class="toolbar">
      <p class="muted small grow" style="margin:0">Every change saved to the website, newest first. Click one to see exactly what changed, or to undo it.</p>
      <select class="select" style="width:auto;height:36px" value=${who} onChange=${e => setWho(e.target.value)} aria-label="Show changes by">
        <option value="">Everyone</option>${people.map(p => html`<option value=${p}>${p}</option>`)}</select>
    </div>
    ${!items ? html`<${Skeleton} rows=${6} />` : !list.length ? html`<${Empty} icon="clock" title="No changes yet" text="Changes published from the admin will show here." />` : html`
    <div class="table-wrap"><table class="t"><thead><tr><th>Who</th><th>What</th><th>When</th><th></th></tr></thead><tbody>
      ${list.map(c => html`<tr onClick=${() => setOpen(c)} tabindex="0" onKeyDown=${e => e.key === 'Enter' && setOpen(c)}>
        <td><div class="who"><${Avatar} name=${c.by} size="sm" /><span><b>${c.by}</b><small>${c.email}</small></span></div></td>
        <td style="white-space:normal;min-width:220px">${/^Undo: /.test(c.message) ? html`<span class="pill">Undo</span> ` : ''}${what(c.message.replace(/^Undo: /, ''))}</td>
        <td class="muted" style="white-space:nowrap" title=${stamp(c.at)}>${stamp(c.at)}<br/><span class="small faint">${ago(c.at)}</span></td>
        <td class="num"><${I} n="caret-right" cls="faint" /></td></tr>`)}
    </tbody></table></div>
    ${more && !who && html`<div style="padding:14px 20px"><button class="btn" onClick=${() => fetchPage(page + 1)}>Show older changes</button></div>`}`}
    ${open && html`<${ChangeDrawer} item=${open} onClose=${() => setOpen(null)} onUndone=${() => { setOpen(null); fetchPage(1, true); }} />`}`;
}

function Value({ v, tone }) {
  if (v == null) return null;
  return html`<div class=${'logval logval--' + tone}><span class="logval__tag">${tone === 'old' ? 'Before' : 'After'}</span>${v === '' ? html`<em class="faint">(empty)</em>` : v}</div>`;
}

function ChangeDrawer({ item, onClose, onUndone }) {
  const [d, setD] = useState(null);
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('history', { params: { sha: item.sha } }).then(r => setD(r.change)).catch(e => { toast(e.message, true); onClose(); }); }, [item.sha]);
  async function preview() {
    setBusy(true);
    try { setPlan(await api('undo', { body: { sha: item.sha, dry: true } })); } catch (e) { toast(e.message, true); }
    setBusy(false);
  }
  async function doUndo(force) {
    setBusy(true);
    try {
      await api('undo', { body: { sha: item.sha, force, message: what(item.message) + ' by ' + item.by } });
      toast('Undone. The website updates in about a minute.');
      onUndone();
    } catch (e) { toast(e.message, true); setBusy(false); }
  }
  const foot = d && (d.undoable
    ? html`<button class="btn btn--primary" disabled=${busy} onClick=${preview}><${I} n="arrow-counter-clockwise" />Undo this change</button>`
    : html`<span class="small muted">${d.reason}</span>`);
  return html`<${Drawer} title="Change details" onClose=${onClose} foot=${foot}>
    <div class="stack">
      <div class="row"><${Avatar} name=${item.by} /><div><b>${item.by}</b><br/><span class="small muted">${item.email}</span></div></div>
      <dl class="kv"><dt>When</dt><dd>${stamp(item.at)} (${ago(item.at)})</dd><dt>What</dt><dd>${what(item.message.replace(/^Undo: /, (/^Undo: /.test(item.message) ? 'Undo of: ' : '')))}</dd></dl>
      ${!d ? html`<${Skeleton} rows=${3} />` : !d.files.length ? html`<p class="muted small">This save did not change anything.</p>` : d.files.map(f => html`<div class="logfile">
        <h4><${I} n=${f.code ? 'code' : /page$/.test(f.label) ? 'browser' : 'file'} />${f.code ? 'Website code: ' + f.path : f.label}</h4>
        ${f.code ? html`<p class="small muted">A change to how the site works, made by your web developer.</p>` : !f.changes.length ? html`<p class="small muted">No visible change.</p>` :
          html`<ul class="loglist">${f.changes.map(c => { const k = KIND[c.kind] || KIND.changed; return html`<li>
            <div class="row" style="gap:8px"><span class=${'pill ' + k[1]}><${I} n=${k[0]} />${k[2]}</span><b class="grow">${c.text || c.where}</b></div>
            ${c.text && c.where && c.where !== 'Sections' && !c.text.includes(c.where) && html`<div class="small faint">${c.where}</div>`}
            <${Value} v=${c.before} tone="old" /><${Value} v=${c.after} tone="new" /></li>`; })}</ul>`}
      </div>`)}
    </div>
    ${plan && html`<${UndoConfirm} plan=${plan} busy=${busy} onClose=${() => setPlan(null)} onGo=${doUndo} />`}
  </${Drawer}>`;
}

function UndoConfirm({ plan, busy, onClose, onGo }) {
  const nothing = !plan.changes.length;
  const foot = html`<button class="btn" onClick=${onClose}>Cancel</button>
    ${!nothing && html`<button class="btn btn--primary" style="margin-left:auto" disabled=${busy} onClick=${() => onGo(false)}>${plan.conflicts.length ? 'Undo the rest' : 'Undo it'}</button>`}
    ${plan.conflicts.length > 0 && html`<button class="btn" style=${nothing ? 'margin-left:auto' : ''} disabled=${busy} onClick=${() => onGo(true)}>Undo anyway</button>`}`;
  return html`<${Modal} title="Undo this change?" onClose=${onClose} width=${520} foot=${foot}>
    <div class="stack">
      ${nothing && !plan.conflicts.length ? html`<p>This change has already been undone. There is nothing left to put back.</p>`
        : html`<p>${nothing ? 'Everything in this change has been changed again since.' : 'This puts back how ' + plan.changes.map(c => c.label).join(', ') + ' looked before the change. Later changes by other people stay as they are.'}</p>`}
      ${plan.conflicts.length > 0 && html`<div class="note"><${I} n="warning" /><span class="grow"><b>Changed again since</b>
        <ul class="small" style="margin:6px 0 0 16px">${plan.conflicts.map(c => html`<li>${c.where ? c.where + ': ' : ''}${c.text}</li>`)}</ul>
        <span class="small">“Undo anyway” also puts these back, replacing the newer versions.</span></span></div>`}
    </div>
  </${Modal}>`;
}

function OtherActivity() {
  const [items, setItems] = useState(null);
  useEffect(() => { api('activity', { params: { all: 1 } }).then(d => setItems(d.activity)).catch(() => setItems([])); }, []);
  if (!items) return html`<${Skeleton} rows=${6} />`;
  if (!items.length) return html`<${Empty} icon="clock" title="Nothing yet" text="Bookings and team changes will show here." />`;
  return html`<div class="table-wrap"><table class="t"><thead><tr><th>Who</th><th>What</th><th>When</th></tr></thead><tbody>
    ${items.map(a => html`<tr style="cursor:default"><td><div class="who"><${Avatar} name=${a.by} size="sm" /><span><b>${a.by}</b></span></div></td>
      <td style="white-space:normal;min-width:220px">${a.text}</td><td class="muted" style="white-space:nowrap">${stamp(a.at)}<br/><span class="small faint">${ago(a.at)}</span></td></tr>`)}
  </tbody></table></div>`;
}
