#!/usr/bin/env node
/* Creates the admin's tables in the MySQL database (safe to run again).
   The deploy runs it on the server after every push:

     ~/talisman-app/.node/bin/node ~/talisman-app/hosting/bluehost/migrate.js */

const fs = require('fs');
const os = require('os');
const path = require('path');

const file = process.env.TALISMAN_CONFIG || path.join(os.homedir(), 'talisman-config.json');
if (!fs.existsSync(file)) { console.log('No ' + file + ' yet: skipping the database step. See hosting/bluehost/README.md.'); process.exit(0); }
const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const [k, v] of Object.entries(cfg)) if (v !== '' && v != null && process.env[k] === undefined) process.env[k] = String(v);
process.env.TALISMAN_HOSTED = '1';

const store = require('../../server/store');
if (!store.MYSQL) { console.log('MYSQL_DATABASE / MYSQL_USER are not set in ' + file + ': skipping the database step.'); process.exit(0); }

(async () => {
  await store.migrate();
  const users = Object.keys(await store.all('users')).length;
  console.log('Database ready (' + users + ' admin account' + (users === 1 ? '' : 's') + ').');
  const missing = ['SESSION_SECRET', 'GITHUB_TOKEN'].filter(k => !process.env[k]);
  if (missing.length) console.log('Still missing in talisman-config.json: ' + missing.join(', '));
  if (!users && !process.env.ADMIN_SETUP_CODE) console.log('Add ADMIN_SETUP_CODE to create the first admin account.');
})().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => store.end());
