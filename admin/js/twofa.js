/* Two-step sign-in screens: setting it up (required before using the admin),
   showing backup codes, and the code step when signing in. */
import { html, useState, useEffect, api, setState, toast, I, Field } from './core.js';
import qrcode from '../vendor/qrcode.mjs';

function Qr({ text }) {
  const q = qrcode(0, 'M');
  q.addData(text); q.make();
  return html`<img src=${q.createDataURL(5, 8)} alt="QR code to scan with your authenticator app" width="200" height="200" style="image-rendering:pixelated;border-radius:10px;background:#fff" />`;
}

export function BackupCodes({ codes, onDone, doneLabel }) {
  const text = codes.join('\n');
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['Talisman admin backup codes\nEach code works once. Keep them somewhere safe.\n\n' + text + '\n'], { type: 'text/plain' }));
    a.download = 'talisman-admin-backup-codes.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  return html`<div class="stack">
    <p>If you lose your phone, sign in with one of these instead of a code. <b>Each works once, and they are only shown now.</b> Save them somewhere safe, like a password manager.</p>
    <div class="codes">${codes.map(c => html`<code>${c}</code>`)}</div>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn" onClick=${() => { navigator.clipboard.writeText(text); toast('Copied'); }}><${I} n="copy" />Copy</button>
      <button class="btn" onClick=${download}><${I} n="download-simple" />Download</button>
      ${onDone && html`<button class="btn btn--primary" style="margin-left:auto" onClick=${onDone}>${doneLabel || 'I have saved them'}</button>`}
    </div>
  </div>`;
}

// Scan, type a code, save backup codes. `password` is needed only to move an existing setup.
export function SetupSteps({ password, onFinished, onCancel }) {
  const [start, setStart] = useState(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [showKey, setShowKey] = useState(false);
  useEffect(() => { api('twofa', { body: { action: 'start', password } }).then(setStart).catch(e => { setErr(e.message); }); }, []);
  async function confirm(e) {
    e.preventDefault(); setBusy(true); setErr('');
    try { const d = await api('twofa', { body: { action: 'confirm', code } }); setCodes(d.codes); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  }
  if (codes) return html`<div class="stack"><h3 style="font-family:var(--serif)">Two-step sign-in is on</h3><${BackupCodes} codes=${codes} onDone=${onFinished} /></div>`;
  return html`<form class="stack" onSubmit=${confirm}>
    ${err && html`<div class="err" role="alert">${err}</div>`}
    <ol class="steps">
      <li><b>Install an authenticator app</b> on your phone if you don't have one: Google Authenticator, Microsoft Authenticator or 1Password all work.</li>
      <li><b>Scan this code</b> with the app (tap + or “Add account”).
        <div class="qrbox">${start ? html`<${Qr} text=${start.uri} />` : html`<div class="skel" style="width:200px;height:200px"></div>`}</div>
        ${start && (showKey ? html`<p class="small muted">Can't scan? Type this key into the app instead:<br/><code class="key">${start.secret.replace(/(.{4})/g, '$1 ').trim()}</code></p>`
          : html`<button type="button" class="linkbtn small" onClick=${() => setShowKey(true)}>Can't scan it?</button>`)}</li>
      <li><b>Type the 6-digit code</b> the app now shows for Talisman Admin.
        <input class="input otp" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123 456" value=${code} onInput=${e => setCode(e.target.value.replace(/[^\d ]/g, ''))} required /></li>
    </ol>
    <div class="row" style="gap:8px">
      ${onCancel && html`<button type="button" class="btn" onClick=${onCancel}>Cancel</button>`}
      <button class="btn btn--primary" style="margin-left:auto" disabled=${busy || !start || code.replace(/\D/g, '').length !== 6}>${busy ? 'Checking…' : 'Turn on two-step sign-in'}</button>
    </div>
  </form>`;
}

// Shown instead of the admin until two-step sign-in is set up.
export function RequireSetup() {
  async function finished() { setState({ me: await api('me') }); }
  async function out() { await api('logout', { body: {} }); setState({ me: await api('me') }); }
  return html`<div class="auth__form" style="min-height:100vh"><div class="auth__box" style="max-width:520px">
    <div class="brand"><img src="/assets/img/logo.png" alt="" /><div><b>Talisman</b><small>Admin</small></div></div>
    <div><h1>Protect your account</h1>
    <p class="muted" style="margin-top:6px">The admin now asks for a code from your phone as well as your password. It takes about a minute to set up, once.</p></div>
    <${SetupSteps} onFinished=${finished} />
    <button class="linkbtn small muted" onClick=${out}>Sign out</button>
  </div></div>`;
}

// The second sign-in step.
export function CodeStep({ ticket, onBack }) {
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api('login2', { body: { ticket, code } }); setState({ me: await api('me') }); }
    catch (x) { setErr(x.message); if (/sign in again|too long/i.test(x.message)) setTimeout(onBack, 1500); }
    setBusy(false);
  }
  return html`<form class="auth__box" onSubmit=${submit}>
    <div class="brand"><img src="/assets/img/logo.png" alt="" /><div><b>Talisman</b><small>Admin</small></div></div>
    <div><h1>${backup ? 'Use a backup code' : 'Enter your code'}</h1>
    <p class="muted" style="margin-top:6px">${backup ? 'Type one of the backup codes you saved. Each works once.' : 'Open your authenticator app and type the 6-digit code for Talisman Admin.'}</p></div>
    ${err && html`<div class="err" role="alert">${err}</div>`}
    ${backup ? html`<${Field} label="Backup code"><input class="input" autocomplete="off" placeholder="abcd-efgh" value=${code} onInput=${e => setCode(e.target.value)} required /></${Field}>`
      : html`<${Field} label="Code"><input class="input otp" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123 456" value=${code} onInput=${e => setCode(e.target.value.replace(/[^\d ]/g, ''))} required ref=${el => el && !el._f && (el._f = 1, setTimeout(() => el.focus()))} /></${Field}>`}
    <button class="btn btn--primary" style="height:44px;justify-content:center" disabled=${busy}>${busy ? 'Checking…' : 'Sign in'}</button>
    <div class="row small" style="justify-content:space-between">
      <button type="button" class="linkbtn" onClick=${() => { setBackup(!backup); setCode(''); setErr(''); }}>${backup ? 'Use the app code instead' : 'Lost your phone? Use a backup code'}</button>
      <button type="button" class="linkbtn muted" onClick=${onBack}>Back</button>
    </div>
    <p class="small muted">No phone and no backup codes? Ask the owner to reset your two-step sign-in from the Team page.</p>
  </form>`;
}
