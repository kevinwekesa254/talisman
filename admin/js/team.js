/* Team members and roles, your own password, and what is connected. */
import { html, useState, useEffect, api, useApp, setState, toast, I, Avatar, Empty, Skeleton, Modal, Field, ago, confirmBox } from './core.js';
import { SetupSteps, BackupCodes } from './twofa.js';

const ROLE_TEXT = {
  admin: 'Everything, including adding and removing team members.',
  manager: 'Bookings, customers and the website. Not the team.',
  editor: 'Words, pictures, menus and hours on the website.',
  frontdesk: 'Bookings and customer details.'
};

function Password({ value }) {
  return html`<div class="note"><${I} n="key" /><span class="grow">Their password, shown once: <b style="font-family:ui-monospace,monospace;font-size:15px">${value}</b><br/>
    <span class="small">Share it privately. They can change it after signing in.</span></span>
    <button class="btn btn--sm" onClick=${() => { navigator.clipboard.writeText(value); toast('Copied'); }}><${I} n="copy" />Copy</button></div>`;
}

export function Team() {
  const s = useApp();
  const [users, setUsers] = useState(null);
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const meOwner = s.me.user.owner;
  const refresh = () => api('users').then(d => setUsers(d.users.sort((a, b) => (a.created < b.created ? -1 : 1))));
  useEffect(() => { refresh(); }, []);
  async function patch(u, p, msg) {
    try { const d = await api('users', { method: 'PATCH', body: Object.assign({ email: u.email }, p) }); if (d.password) setShown({ name: u.name, password: d.password }); refresh(); if (msg) toast(msg); }
    catch (e) { toast(e.message, true); }
  }
  async function del(u) {
    if (!(await confirmBox('Remove ' + u.name + ' from the team? They will not be able to sign in.', 'Remove'))) return;
    try { await api('users', { method: 'DELETE', body: { email: u.email } }); refresh(); toast('Removed'); } catch (e) { toast(e.message, true); }
  }
  return html`<div class="card"><div class="card__head"><h3><${I} n="user-gear" />Team</h3><button class="btn btn--primary" onClick=${() => setAdding(true)}><${I} n="user-plus" />Add someone</button></div>
    ${shown && html`<div style="padding:12px 20px 0"><${Password} value=${shown.password} /></div>`}
    ${!users ? html`<${Skeleton} rows=${3} />` : html`<div class="table-wrap"><table class="t"><thead><tr><th>Person</th><th>Role</th><th>Last signed in</th><th></th></tr></thead>
      <tbody>${users.map(u => { const locked = u.owner && !meOwner; const self = u.email === s.me.user.email; return html`<tr style="cursor:default">
        <td><div class="who"><${Avatar} name=${u.name} size="sm" /><span><b>${u.name}${self ? ' (you)' : ''}${u.owner && html` <span class="pill pill--accent" style="margin-left:6px;font-size:11.5px;padding:1px 8px" title="The owner can never be removed or demoted by anyone else."><${I} n="crown-simple" />Owner</span>`}</b><small>${u.email}</small></span></div></td>
        <td>${locked || (u.owner && self) ? html`<span class="pill">${s.me.roles[u.role]}</span>` : html`<select class="select" style="width:auto;height:34px" value=${u.role} onChange=${e => patch(u, { role: e.target.value }, 'Role changed')}>${Object.entries(s.me.roles).map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select>`}
          ${u.disabled && html` <span class="pill pill--red">Switched off</span>`}</td>
        <td class="muted">${u.last_login ? ago(u.last_login) : 'Never'}<br/>${u.twofa ? html`<span class="small" style="color:var(--green)"><${I} n="shield-check" /> Two-step on</span>` : html`<span class="small" style="color:var(--amber)"><${I} n="shield-warning" /> Two-step not set up</span>`}</td>
        <td class="num">${!locked && html`<span class="row" style="justify-content:flex-end;gap:4px">
          <button class="btn btn--xs" onClick=${() => setRenaming(u)}><${I} n="pencil-simple" />Rename</button>
          ${!self && html`
          <button class="btn btn--xs" onClick=${() => patch(u, { reset: true })}><${I} n="key" />New password</button>
          ${u.twofa && html`<button class="btn btn--xs" title="For a lost phone: they set up two-step sign-in again next time" onClick=${async () => { if (await confirmBox('Reset two-step sign-in for ' + u.name + '? They will be signed out and set it up again with their phone next time.', 'Reset')) patch(u, { reset2fa: true }, 'Two-step sign-in reset'); }}><${I} n="shield-slash" />Reset two-step</button>`}
          <button class="btn btn--xs" onClick=${() => patch(u, { disabled: !u.disabled }, u.disabled ? 'Switched on' : 'Switched off')}>${u.disabled ? 'Switch on' : 'Switch off'}</button>
          ${!u.owner && html`<button class="btn btn--xs btn--ghost btn--danger" aria-label="Remove" onClick=${() => del(u)}><${I} n="trash" /></button>`}`}</span>`}</td></tr>`; })}</tbody></table></div>`}
  </div>
  <div class="card"><div class="card__head"><h3><${I} n="shield-check" />What each role can do</h3></div><div class="card__body"><dl class="kv" style="grid-template-columns:150px 1fr">
    ${Object.entries(s.me.roles).map(([k, l]) => html`<dt><b style="color:var(--ink);font-weight:550">${l}</b></dt><dd class="muted">${ROLE_TEXT[k]}</dd>`)}</dl></div></div>
  ${renaming && html`<${Rename} person=${renaming} onClose=${() => setRenaming(null)} onSave=${async name => { await patch(renaming, { name }, 'Name changed'); setRenaming(null); if (renaming.email === s.me.user.email) setState({ me: await api('me') }); }} />`}
  ${adding && html`<${AddPerson} roles=${s.me.roles} onClose=${() => setAdding(false)} onDone=${(u, pw) => { setAdding(false); setShown({ name: u.name, password: pw }); refresh(); }} />`}`;
}

function Rename({ person, onClose, onSave }) {
  const [name, setName] = useState(person.name);
  return html`<${Modal} title=${'Rename ' + person.name} onClose=${onClose} width=${440} foot=${html`<button class="btn" onClick=${onClose}>Cancel</button><button class="btn btn--primary" style="margin-left:auto" disabled=${!name.trim()} onClick=${() => onSave(name.trim())}>Save name</button>`}>
    <${Field} label="Name" hint="Shown in the admin and on the changes they save from now on."><input class="input" value=${name} maxlength="60" onInput=${e => setName(e.target.value)} onKeyDown=${e => e.key === 'Enter' && name.trim() && onSave(name.trim())} ref=${el => el && !el._f && (el._f = 1, setTimeout(() => el.select()))} /></${Field}>
  </${Modal}>`;
}

function AddPerson({ roles, onClose, onDone }) {
  const [f, setF] = useState({ name: '', email: '', role: 'frontdesk' });
  async function save() {
    try { const d = await api('users', { body: f }); onDone(d.user, d.password); toast(d.user.name + ' added'); } catch (e) { toast(e.message, true); }
  }
  return html`<${Modal} title="Add someone to the team" onClose=${onClose} foot=${html`<button class="btn" onClick=${onClose}>Cancel</button><button class="btn btn--primary" style="margin-left:auto" onClick=${save}>Add and make a password</button>`}>
    <${Field} label="Name"><input class="input" value=${f.name} onInput=${e => setF(Object.assign({}, f, { name: e.target.value }))} /></${Field}>
    <${Field} label="Email" hint="They sign in with this."><input class="input" type="email" value=${f.email} onInput=${e => setF(Object.assign({}, f, { email: e.target.value }))} /></${Field}>
    <div class="field"><span class="label">Role</span><div class="stack" style="gap:8px">${Object.entries(roles).map(([k, l]) => html`
      <label class="check" style="align-items:flex-start;padding:10px 12px;border:1px solid ${f.role === k ? 'var(--accent)' : 'var(--line)'};border-radius:10px;background:${f.role === k ? 'var(--accent-soft)' : 'transparent'}">
        <input type="radio" name="role" checked=${f.role === k} onChange=${() => setF(Object.assign({}, f, { role: k }))} style="margin-top:2px" />
        <span><b style="font-weight:550">${l}</b><br/><span class="small muted">${ROLE_TEXT[k]}</span></span></label>`)}</div></div>
  </${Modal}>`;
}

export function Account() {
  const s = useApp();
  const [f, setF] = useState({ current: '', next: '' });
  async function save(e) {
    e.preventDefault();
    try { await api('password', { body: f }); setF({ current: '', next: '' }); toast('Password changed'); } catch (x) { toast(x.message, true); }
  }
  const u = s.me.user;
  return html`<div class="card" style="max-width:560px"><div class="card__head"><h3><${I} n="user" />Your account</h3></div><div class="card__body stack">
    <div class="row"><${Avatar} name=${u.name} size="lg" /><div><b>${u.name}</b><br/><span class="muted">${u.email} · ${s.me.roles[u.role]}</span></div></div>
    <form class="stack" onSubmit=${save}>
      <${Field} label="Current password"><input class="input" type="password" autocomplete="current-password" value=${f.current} onInput=${e => setF(Object.assign({}, f, { current: e.target.value }))} /></${Field}>
      <${Field} label="New password" hint="At least 10 characters."><input class="input" type="password" autocomplete="new-password" minlength="10" value=${f.next} onInput=${e => setF(Object.assign({}, f, { next: e.target.value }))} /></${Field}>
      <button class="btn btn--primary" style="justify-self:start">Change password</button>
    </form>
  </div></div>
  <${TwoStep} />`;
}

function TwoStep() {
  const s = useApp();
  const u = s.me.user;
  const [mode, setMode] = useState(null);   // 'move' | 'codes'
  const [pw, setPw] = useState('');
  const [codes, setCodes] = useState(null);
  const [step, setStep] = useState(0);
  async function newCodes() {
    try { const d = await api('twofa', { body: { action: 'codes', password: pw } }); setCodes(d.codes); setPw(''); setState({ me: await api('me') }); } catch (e) { toast(e.message, true); }
  }
  const close = () => { setMode(null); setPw(''); setCodes(null); setStep(0); };
  return html`<div class="card" style="max-width:560px"><div class="card__head"><h3><${I} n="shield-check" />Two-step sign-in</h3></div><div class="card__body stack">
    <p><span class="pill pill--green"><${I} n="check" />On</span> <span class="muted small">since ${u.twofa_at ? ago(u.twofa_at) : 'set up'} · ${u.backup_left} backup code${u.backup_left === 1 ? '' : 's'} left</span></p>
    <p class="small muted">You sign in with your password and a code from your authenticator app.</p>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn" onClick=${() => setMode('move')}><${I} n="device-mobile" />Move to a new phone</button>
      <button class="btn" onClick=${() => setMode('codes')}><${I} n="list-numbers" />New backup codes</button>
    </div>
  </div></div>
  ${mode && html`<${Modal} title=${mode === 'move' ? 'Move to a new phone' : 'New backup codes'} onClose=${close} width=${520}>
    ${codes ? html`<${BackupCodes} codes=${codes} onDone=${close} doneLabel="Done" />`
    : mode === 'move' && step === 1 ? html`<${SetupSteps} password=${pw} onCancel=${close} onFinished=${async () => { close(); setState({ me: await api('me') }); toast('Moved to your new phone'); }} />`
    : html`<form class="stack" onSubmit=${e => { e.preventDefault(); if (mode === 'move') setStep(1); else newCodes(); }}>
        <p class="small muted">${mode === 'move' ? 'Your old phone stops working for sign-in once the new one is set up. Your backup codes are replaced too.' : 'Your old backup codes stop working.'}</p>
        <${Field} label="Your password"><input class="input" type="password" autocomplete="current-password" value=${pw} onInput=${e => setPw(e.target.value)} required /></${Field}>
        <button class="btn btn--primary" style="justify-self:start">Continue</button></form>`}
  </${Modal}>`}`;
}

