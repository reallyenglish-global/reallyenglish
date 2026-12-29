import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from 'pg';
import { enqueue, processOne } from '../src/lib/outbox.ts';
import { POST } from '../src/pages/api/leads.ts';

const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
const dir = mkdtempSync(join(tmpdir(), 'twenty-'));
const data = join(dir, 'data');
const role = 'twenty_synthetic';
const env = { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir };
const pg = (cmd, ...args) => execFileSync(join(bin, cmd), args, { env, cwd: dir });
let db, started = false;
const hooks = registerHooks({ resolve(name, context, next) {
  return next(name === '../../lib/site' ? `${name}.ts` : name, context);
} });

test.after(async () => {
  hooks.deregister();
  try { await db?.end(); } finally {
    if (started) pg('pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop');
    rmSync(dir, { recursive: true });
  }
});

test.before(async () => {
  assert.match(dir, /^\/[a-zA-Z0-9_./-]+$/);
  assert.ok(Buffer.byteLength(dir) < 90);
  process.env = { ...env, NODE_ENV: 'test', CRM_MODE: 'twenty-outbox-postgres', CRM_OUTBOX_SOCKET: dir,
    CMS_CONTENT_MODE: 'published', CMS_API_URL: 'http://127.0.0.1:1337', CMS_READ_TOKEN: 'fixture',
    TWENTY_BASE_URL: 'http://127.0.0.1:3000', TWENTY_API_KEY: 'fixture' };
  globalThis.fetch = async url => {
    if (url.port === '3000') throw Error('fixture outage');
    assert.equal(url.port, '1337');
    return Response.json({ path: '/', locale: 'en', canonical: 'https://www.reallyenglish.com/' });
  };
  pg('initdb', '-D', data, '-U', 'bootstrap', '--auth-local=trust', '--auth-host=reject', '-E', 'UTF8');
  pg('pg_ctl', '-D', data, '-l', join(dir, 'log'), '-w', 'start', '-o',
    `-h '' -k ${dir} -p 5432 -c cluster_name=${role}`);
  started = true;
  const config = { host: dir, port: 5432, ssl: false };
  const admin = new Client({ ...config, user: 'bootstrap', database: 'postgres' });
  await admin.connect();
  try {
    assert.deepEqual((await admin.query(`SELECT current_setting('data_directory') AS path,
      current_setting('listen_addresses') AS listen, current_database() AS db`)).rows,
      [{ path: data, listen: '', db: 'postgres' }]);
    await admin.query('CREATE ROLE twenty_synthetic LOGIN');
    await admin.query('CREATE DATABASE twenty_synthetic OWNER twenty_synthetic');
  } finally { await admin.end(); }
  db = new Client({ ...config, user: role, database: role });
  await db.connect();
  assert.deepEqual((await db.query(`SELECT current_database() AS db, current_user AS owner,
    current_setting('cluster_name') AS cluster, current_setting('port') AS port,
    current_setting('is_superuser') AS admin, inet_server_addr() AS addr`)).rows,
    [{ db: role, owner: role, cluster: role, port: '5432', admin: 'off', addr: null }]);
  await db.query(readFileSync(new URL('./outbox-postgres.sql', import.meta.url), 'utf8'));
});

test.beforeEach(async () => { await db.query('DELETE FROM outbox'); });

function submission() {
  const lead = { firstName: 'Synthetic', lastName: 'Test', email: 'test@example.invalid',
    message: 'Synthetic enquiry.', consent: true, sourcePath: '/', locale: 'en', submissionId: randomUUID() };
  return (changes = {}) => POST({ clientAddress: lead.submissionId, request: new Request('http://localhost/api/leads', {
    method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...lead, ...changes }),
  }) });
}

test('concurrent submissions commit once and reject changed payloads', async () => {
  const submit = submission();
  const responses = await Promise.all([submit(), submit(), submit()]);
  for (const response of responses) {
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { ok: true, mode: 'queued' });
  }
  assert.equal((await submit({ message: 'Another message.' })).status, 409);
  assert.deepEqual((await db.query('SELECT state, attempts FROM outbox')).rows, [{ state: 'queued', attempts: 0 }]);
});

test('worker retries on outage, bounds claims and scrubs terminal payload', async () => {
  const submit = submission();
  assert.equal((await submit()).status, 202);
  const start = Date.now();
  for (const offset of [0, 10000, 30000, 70000]) {
    assert.equal(await processOne(start + offset), 'retry');
    assert.equal(await processOne(start + offset + 9999), 'idle');
  }
  assert.equal(await processOne(start + 150000), 'dead');
  assert.equal((await submit()).status, 502);
  assert.deepEqual((await db.query('SELECT state, attempts, payload FROM outbox')).rows,
    [{ state: 'dead', attempts: 5, payload: null }]);
});

test('a locked head does not block another due job', async () => {
  for (let i = 0; i < 2; i++) assert.equal((await submission()()).status, 202);
  await db.query('BEGIN');
  try {
    const { rows: [head] } = await db.query('SELECT key FROM outbox ORDER BY due, key LIMIT 1 FOR UPDATE');
    assert.equal(await processOne(), 'retry');
    const { rows } = await db.query('SELECT key, attempts FROM outbox ORDER BY attempts');
    assert.deepEqual(rows.map(row => row.attempts), [0, 1]);
    assert.equal(rows[0].key, head.key);
  } finally { await db.query('ROLLBACK'); }
});

test('SIGKILL after remote create: competing workers reclaim once, reconcile and never repost', async t => {
  const submit = submission();
  assert.equal((await submit()).status, 202);
  const { rows: [lead] } = await db.query('SELECT created, hash, key FROM outbox');
  const posted = Promise.withResolvers();
  let saved, posts = 0;
  const server = createServer(async (req, res) => {
    if (req.method === 'POST') {
      posts++;
      let body = '';
      for await (const chunk of req) body += chunk;
      saved = { ...JSON.parse(body), id: randomUUID() };
      posted.resolve(); // Hold response until the worker is killed.
    } else {
      res.end(JSON.stringify({ data: { websiteLeads: saved ? [saved] : [] } }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  function worker() {
    const env = { ...process.env, TWENTY_BASE_URL: `http://127.0.0.1:${server.address().port}` };
    const child = execFile(process.execPath, ['scripts/outbox-worker.mjs'], { env, timeout: 12000 });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    const done = once(child, 'close').then(([code, signal]) => {
      if (signal) return signal;
      assert.equal(code, 0);
      return output.trim();
    });
    return { child, done };
  }
  const first = worker();
  await Promise.race([posted.promise, first.done.then(() => assert.fail('worker exited before POST'))]);
  first.child.kill('SIGKILL');
  assert.equal(await first.done, 'SIGKILL');
  assert.equal(saved.consentAt, new Date(Number(lead.created)).toISOString());
  assert.equal(saved.payloadHash, lead.hash);
  assert.equal(saved.dedupKey, lead.key);
  assert.equal(await worker().done, 'idle');
  // Advance the persisted lease instead of sleeping a minute.
  assert.equal((await db.query(`UPDATE outbox SET due = 0 WHERE attempts = 1 AND state = 'queued'`)).rowCount, 1);
  assert.deepEqual((await Promise.all([worker().done, worker().done])).sort(), ['delivered', 'idle']);
  assert.equal(posts, 1);
  assert.deepEqual((await db.query('SELECT state, attempts, payload FROM outbox')).rows,
    [{ state: 'delivered', attempts: 2, payload: null }]);
  assert.deepEqual(await (await submit()).json(), { ok: true, mode: 'delivered' });
});

test('late completion cannot overwrite a reclaimed lease', async t => {
  assert.equal((await submission()()).status, 202);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; release.resolve(); });
  globalThis.fetch = async () => {
    entered.resolve();
    await release.promise;
    throw Error('late outage');
  };
  const start = Date.now();
  const late = processOne(start);
  await Promise.race([entered.promise, late.then(() => assert.fail('missing first claim'))]);
  globalThis.fetch = original;
  assert.equal(await processOne(start + 59999), 'idle');
  assert.equal(await processOne(start + 60000), 'retry');
  release.resolve();
  assert.equal(await late, 'superseded');
  assert.equal(Number((await db.query('SELECT due FROM outbox')).rows[0].due), start + 80000);
});

test('synthetic-only configuration fails closed without fallback', async t => {
  const original = process.env;
  t.after(() => { process.env = original; });
  assert.equal((await submission()({ email: 'test@example.org' })).status, 400);
  for (const change of [{ NODE_ENV: 'production' }, { CRM_OUTBOX_SOCKET: 'localhost' },
    { CRM_OUTBOX_SOCKET: `${dir},` }, { CRM_OUTBOX_SOCKET: '' }]) {
    process.env = { ...original, ...change };
    assert.equal((await submission()()).status, 502);
    await assert.rejects(processOne());
  }
  process.env = { ...original, TWENTY_BASE_URL: 'https://crm.invalid' };
  await assert.rejects(processOne(), /local_crm_required/);
  assert.equal((await db.query('SELECT key FROM outbox')).rowCount, 0);
});

test('expired, final abandoned and corrupt jobs are scrubbed without HTTP', async t => {
  for (let i = 0; i < 3; i++) assert.equal((await submission()()).status, 202);
  const { rows } = await db.query('SELECT key FROM outbox');
  await db.query('UPDATE outbox SET created = 0 WHERE key = $1', [rows[0].key]);
  await db.query('UPDATE outbox SET attempts = 5 WHERE key = $1', [rows[1].key]);
  await db.query(`UPDATE outbox SET payload = '{}' WHERE key = $1`, [rows[2].key]);
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw Error('unexpected HTTP'); };
  assert.equal(await processOne(), 'dead');
  assert.equal(calls, 0);
  assert.equal((await db.query(`SELECT key FROM outbox WHERE state = 'dead' AND payload IS NULL`)).rowCount, 3);
});

test('PostgreSQL rehearsal rejects a nonlocal CMS before fetch', async t => {
  const original = process.env, fetch = globalThis.fetch;
  t.after(() => { process.env = original; globalThis.fetch = fetch; });
  process.env = { ...original, CMS_API_URL: 'https://cms.invalid:1337' };
  let calls = 0;
  globalThis.fetch = (...args) => { calls++; return fetch(...args); };
  assert.equal((await submission()()).status, 502);
  assert.equal(calls, 0);
});

test('direct PostgreSQL enqueue refuses non-synthetic or unconsented payloads', async () => {
  const lead = { consent: true, brandSlug: 'reallyenglish', email: 'test@example.invalid',
    submissionId: randomUUID(), consentVersion: 'website-enquiry-v1' };
  for (const change of [{ consent: false }, { email: 'test@example.com' }, { brandSlug: 'other' }]) {
    await assert.rejects(async () => enqueue({ ...lead, ...change }), /synthetic_payload_required/);
  }
  assert.equal((await db.query('SELECT key FROM outbox')).rowCount, 0);
});
