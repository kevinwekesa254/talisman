# Hosting on Bluehost

The whole site — public pages, the admin, bookings, the Eat App webhook and
videos — runs on the Bluehost plan (cPanel user `thetalis`, server
`box2401.bluehost.com`, dedicated IP `50.87.175.206`).

## How it works

Bluehost's shared hosting runs Apache and PHP, not a Node server. So:

| On Vercel | On Bluehost |
|---|---|
| Static pages from `dist/` | The same `dist/`, in `public_html/thetalismanrestaurant/` |
| `api/admin.js`, `api/book.js`, `api/eatapp.js` (Node functions) | `api/run.php` starts the **same** Node code (`hosting/bluehost/bridge.js`) for each request. Node lives in `~/talisman-app/.node/` |
| Upstash Redis | A MySQL database on Bluehost (`talisman_kv`, `talisman_rl` tables) |
| Vercel Blob (videos) | `assets/video/` on the server, uploaded through `api/video-upload.php` |
| `vercel.json` headers and redirects | `.htaccess`, generated from `vercel.json` by `tools/hosting/bluehost.js` |
| Vercel env variables | `~/talisman-config.json` (outside the website folder, never in git) |
| Vercel redeploys on every push | `.github/workflows/deploy-bluehost.yml` builds and uploads on every push to `main` |

Nothing changes for the team: publishing in the admin is still a commit to
`main`, and the site updates about two minutes later.

On the server:

```
~/talisman-app/                   the code (uploaded by the deploy; don't edit here)
~/talisman-app/.node/             Node.js (installed by the first deploy)
~/talisman-config.json            secrets and database details
~/logs/talisman-api.log           server-code errors — look here first if something fails
~/backups/                        the old folder, saved before the first deploy
~/public_html/thetalismanrestaurant/   the live website
    assets/video/                 videos uploaded in the admin (only here: include in backups)
```

## One-time setup

### 1. Database (cPanel → MySQL Database Wizard)
- Database: `talisman` → becomes `thetalis_talisman`
- User: `talisman` → becomes `thetalis_talisman`, with a strong password
- Privileges: **All privileges**

### 2. Config file (cPanel → File Manager, home folder)
Create `talisman-config.json` next to `public_html` (not inside it), copying
`talisman-config.example.json`. Fill in:
- `SESSION_SECRET` — **the same value as on Vercel** if you will import the team accounts (step 6): two-step sign-in codes are stored encrypted with it, and a new value makes them unreadable. Only for a fresh start, a new random string (`openssl rand -hex 32`)
- `MYSQL_*` — from step 1
- `GITHUB_TOKEN` — the same kind of token Vercel has (fine-grained, this repo, Contents read/write)
- `ADMIN_SETUP_CODE` — only if starting with no accounts (step 6 imports them instead)
- `BREVO_API_KEY`, `EMAIL_FROM`, `NOTIFY_EMAIL`, `EATAPP_WEBHOOK_SECRET`, `EATAPP_RESTAURANT_ID` — copy from Vercel → Settings → Environment Variables

The deploy sets its permissions to owner-only.

### 3. SSH key for GitHub (cPanel → SSH Access → Manage SSH Keys)
Generate a key (no passphrase), then **Manage → Authorize**. View the
**private** key and paste it into GitHub as the secret `BLUEHOST_SSH_KEY`.

### 4. GitHub (repo → Settings → Secrets and variables → Actions)
Secrets: `BLUEHOST_HOST` = `box2401.bluehost.com`, `BLUEHOST_USER` = `thetalis`, `BLUEHOST_SSH_KEY`.
Variables: `BLUEHOST_WEBROOT`, `BLUEHOST_SITE_URL` (see step 5 for test values, step 8 for live).

### 5. Test address first
cPanel → Domains → Create a new domain: `new.thetalismanrestaurant.com`,
document root `public_html/talisman-new`. Make sure it has SSL (cPanel → SSL/TLS
Status → Run AutoSSL). Then set:
- `BLUEHOST_WEBROOT` = `public_html/talisman-new`
- `BLUEHOST_SITE_URL` = `https://new.thetalismanrestaurant.com`

Run **Actions → Deploy to Bluehost → Run workflow** (or push to `main`).

### 6. Bring the data over from Vercel (if there is real data)
cPanel → Terminal:
```
cd ~/talisman-app
KV_REST_API_URL='…' KV_REST_API_TOKEN='…' .node/bin/node hosting/bluehost/import-upstash.js --dry
KV_REST_API_URL='…' KV_REST_API_TOKEN='…' .node/bin/node hosting/bluehost/import-upstash.js
```
(values from Vercel's environment variables). This copies team accounts —
same passwords and two-step sign-in — bookings, customers, activity and drafts.
Videos in the Vercel video store: download them and upload again in the admin.

### 7. Test on new.thetalismanrestaurant.com
- [ ] Every page, the menus (PDF viewer), images, the map, the old-address redirects
- [ ] Admin: sign in with two-step code; bookings, customers, team
- [ ] Page editor: edit, preview, **Publish** — the change appears about 2 minutes later
- [ ] Upload a picture, a menu PDF and a video (try a large one, ~100 MB)
- [ ] Booking form / Eat App widget; booking email arrives
- [ ] `~/logs/talisman-api.log` has no errors

### 8. Go live
1. A day before: cPanel → Zone Editor → `thetalismanrestaurant.com` → lower the TTL of `@` and `www` to 300.
2. Set `BLUEHOST_WEBROOT` = `public_html/thetalismanrestaurant`, `BLUEHOST_SITE_URL` = `https://www.thetalismanrestaurant.com`, run the workflow. (The first run saves the old folder to `~/backups/`.)
3. Zone Editor: point `@` (A record) to `50.87.175.206` and `www` to the same (A) or to `thetalismanrestaurant.com` (CNAME). Remove the Vercel records (`76.76.21.21` / `cname.vercel-dns.com`). **Leave MX, TXT (SPF/DKIM) and other email records alone.** If the domain's nameservers are not Bluehost's, make the same change wherever DNS is managed.
4. cPanel → SSL/TLS Status → Run AutoSSL for both names; confirm `https://www.thetalismanrestaurant.com` shows a valid certificate.
5. Repeat the step 7 checks on the live address.
6. Keep the Vercel project for a week as a fallback (switching the DNS back undoes the move). Then remove the domain in Vercel and disconnect its Git integration, and delete the test domain in cPanel.

## Troubleshooting
- **Admin says “The website’s server is being set up”** — Node or the code is missing: rerun the workflow.
- **“Something went wrong on our side”** — see `~/logs/talisman-api.log`.
- **Publishing doesn't show up** — check the latest run in GitHub → Actions.
- **Video upload fails for big files** — the server may limit request size; ask Bluehost support to allow uploads up to 200 MB for the site.
- **Local preview** (`npm run dev`) is unchanged and needs none of this.
