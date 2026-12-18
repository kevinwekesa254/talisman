/* Reading and saving the site's files (content/*.json, pictures, menu PDFs).

   On this computer they are written straight into the project folder and the
   preview rebuilds. On the live site each save is a commit to the GitHub
   repository (GITHUB_TOKEN), and Vercel republishes the site in about a
   minute. */

const fs = require('fs');
const path = require('path');
const { ROOT, LOCAL } = require('./store');

const TOKEN = process.env.GITHUB_TOKEN;
const REPO = process.env.GITHUB_REPO || 'kevinwekesa254/talisman';
const BRANCH = process.env.GITHUB_BRANCH || 'main';
const USE_GITHUB = !!TOKEN && !(LOCAL && !process.env.FORCE_GITHUB);
const READY = USE_GITHUB || LOCAL;

// Only these parts of the project can be changed from the admin.
const ALLOWED = [/^content\/pages\/[a-z0-9-]+\.json$/, /^content\/(site|menus)\.json$/,
  /^assets\/img\/[a-z0-9][a-z0-9._ -]*\.(jpe?g|png|webp|gif)$/i, /^assets\/img\/menus\/[a-z0-9][a-z0-9._ -]*\.(jpe?g|png|webp)$/i,
  /^assets\/menus\/[a-z0-9][a-z0-9._-]*\.pdf$/i, /^assets\/video\/[a-z0-9][a-z0-9._-]*\.(mp4|webm|mov)$/i];
function check(p) {
  const clean = String(p || '').replace(/^\/+/, '');
  if (clean.includes('..') || !ALLOWED.some(r => r.test(clean))) { const e = new Error('That file cannot be changed here.'); e.status = 400; throw e; }
  return clean;
}

async function gh(method, url, body) {
  const r = await fetch('https://api.github.com/repos/' + REPO + url, {
    method, headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'talisman-admin', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  if (r.status === 404) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error('Could not save to the site files (' + (j.message || r.status) + ').'); e.status = 502; throw e; }
  return j;
}
const enc = p => p.split('/').map(encodeURIComponent).join('/');

async function read(p, asBuffer) {
  p = String(p).replace(/^\/+/, '');
  if (USE_GITHUB) {
    const j = await gh('GET', '/contents/' + enc(p) + '?ref=' + BRANCH);
    if (!j) return null;
    let buf;
    if (j.content) buf = Buffer.from(j.content, 'base64');
    else { // files over 1 MB come without content
      const b = await gh('GET', '/git/blobs/' + j.sha);
      buf = Buffer.from(b.content, 'base64');
    }
    return asBuffer ? buf : buf.toString('utf8');
  }
  try { const buf = fs.readFileSync(path.join(ROOT, p)); return asBuffer ? buf : buf.toString('utf8'); } catch (e) { return null; }
}

async function write(p, data, message, who) {
  p = check(p);
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  if (USE_GITHUB) {
    const cur = await gh('GET', '/contents/' + enc(p) + '?ref=' + BRANCH);
    const body = { message: message || ('Update ' + p), content: buf.toString('base64'), branch: BRANCH };
    if (cur && cur.sha) body.sha = cur.sha;
    if (who && who.email) body.committer = body.author = { name: who.name || who.email, email: who.email };
    await gh('PUT', '/contents/' + enc(p), body);
    return;
  }
  if (!LOCAL) { const e = new Error('Saving is not connected yet.'); e.status = 503; throw e; }
  const full = path.join(ROOT, p);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buf);
}

async function remove(p, message, who) {
  p = check(p);
  if (USE_GITHUB) {
    const cur = await gh('GET', '/contents/' + enc(p) + '?ref=' + BRANCH);
    const body = { message: message || ('Delete ' + p), sha: cur && cur.sha, branch: BRANCH };
    if (who && who.email) body.committer = body.author = { name: who.name || who.email, email: who.email };
    if (cur) await gh('DELETE', '/contents/' + enc(p), body);
    return;
  }
  fs.rmSync(path.join(ROOT, p), { force: true });
}

async function list(dir) {
  dir = dir.replace(/^\/+|\/+$/g, '');
  if (USE_GITHUB) {
    const j = await gh('GET', '/contents/' + enc(dir) + '?ref=' + BRANCH);
    return (j || []).filter(f => f.type === 'file').map(f => ({ name: f.name, path: f.path, size: f.size }));
  }
  try {
    return fs.readdirSync(path.join(ROOT, dir)).filter(n => !n.startsWith('.'))
      .map(n => ({ n, st: fs.statSync(path.join(ROOT, dir, n)) })).filter(x => x.st.isFile())
      .map(x => ({ name: x.n, path: dir + '/' + x.n, size: x.st.size, modified: x.st.mtimeMs }));
  } catch (e) { return []; }
}

/* ---- history: every save is a commit, so the commit list is the change log ---- */
// On this computer (no GitHub) the project's own git history is used.
function git(args, asBuffer) {
  try { return require('child_process').execFileSync('git', args, { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, encoding: asBuffer ? 'buffer' : 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch (e) { return null; }
}
const SHA = /^[0-9a-f]{7,40}$/;

// The newest changes first: [{ sha, at, by, email, message }]
async function commits(page, perPage) {
  page = Math.max(1, parseInt(page, 10) || 1); perPage = Math.min(100, perPage || 30);
  if (USE_GITHUB) {
    const j = await gh('GET', '/commits?sha=' + BRANCH + '&per_page=' + perPage + '&page=' + page) || [];
    return j.map(c => ({ sha: c.sha, at: c.commit.author.date, by: c.commit.author.name, email: c.commit.author.email, message: c.commit.message.split('\n')[0] }));
  }
  const out = git(['log', '--format=%H%x1f%aI%x1f%an%x1f%ae%x1f%s', '-n', String(perPage), '--skip', String((page - 1) * perPage)]) || '';
  return out.split('\n').filter(Boolean).map(l => { const [sha, at, by, email, message] = l.split('\x1f'); return { sha, at, by, email, message }; });
}

// One change: who, when, and which files it touched (added / modified / removed).
async function commit(sha) {
  if (!SHA.test(String(sha))) { const e = new Error('Unknown change.'); e.status = 400; throw e; }
  if (USE_GITHUB) {
    const c = await gh('GET', '/commits/' + sha);
    if (!c) return null;
    return { sha: c.sha, parent: c.parents[0] && c.parents[0].sha, at: c.commit.author.date, by: c.commit.author.name, email: c.commit.author.email, message: c.commit.message.split('\n')[0],
      files: (c.files || []).map(f => ({ path: f.filename, status: f.status === 'renamed' ? 'modified' : f.status })) };
  }
  const head = git(['show', '-s', '--format=%H%x1f%P%x1f%aI%x1f%an%x1f%ae%x1f%s', sha]);
  if (!head) return null;
  const [full, parents, at, by, email, message] = head.trim().split('\x1f');
  const names = git(['diff-tree', '--no-commit-id', '--name-status', '-r', '--root', full]) || '';
  const st = { A: 'added', M: 'modified', D: 'removed' };
  return { sha: full, parent: parents.split(' ')[0] || null, at, by, email, message,
    files: names.split('\n').filter(Boolean).map(l => { const [s, p] = l.split('\t'); return { path: p, status: st[s[0]] || 'modified' }; }) };
}

// A file as it was at a given change (null if it did not exist then).
async function readAt(p, ref, asBuffer) {
  p = String(p).replace(/^\/+/, '');
  if (!ref) return null;
  if (USE_GITHUB) {
    const j = await gh('GET', '/contents/' + enc(p) + '?ref=' + ref);
    if (!j || Array.isArray(j)) return null;
    const buf = j.content ? Buffer.from(j.content, 'base64') : Buffer.from((await gh('GET', '/git/blobs/' + j.sha)).content, 'base64');
    return asBuffer ? buf : buf.toString('utf8');
  }
  const buf = git(['show', ref + ':' + p], true);
  return buf == null ? null : asBuffer ? buf : buf.toString('utf8');
}

module.exports = { read, write, remove, list, check, commits, commit, readAt, USE_GITHUB, READY, REPO };
