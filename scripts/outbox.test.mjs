import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { processOne } from '../src/lib/outbox.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

// Resolve Astro's extensionless import when running the route directly under Node.
const hooks = registerHooks({ resolve(name, context, next) {
  return next(name === '../../lib/site' ? `${name}.ts` : name, context);
} });
const { POST } = await import('../src/pages/api/leads.ts');
test.after(() => hooks.deregister());

test('lost create response: retry reconciles the original consent without another POST', async t => {
  const f = fixture(t);
  await f.submit();
  const [{ created, key, hash }] = f.rows();
  let saved, creates = 0;
  f.crm = (url, opts) => {
    assert.equal(url.pathname, '/rest/websiteLeads');
    if (opts.method === 'POST') {
      creates++;
      saved = { ...JSON.parse(opts.body), id: randomUUID() };
      throw Error('lost response');
    }
    assert.equal(url.searchParams.get('filter'), `dedupKey[eq]:${key}`);
    return Response.json({ data: { websiteLeads: saved ? [saved] : [] } });
  };
  const first = processOne(created);
  assert.equal(await processOne(created), 'idle');
  assert.equal(await first, 'retry');
  assert.equal(saved.consentAt, new Date(created).toISOString());
  assert.equal(saved.payloadHash, hash);
  assert.equal(saved.consent, true);
  assert.equal(saved.sourceUrl, 'https://www.reallyenglish.com/');
  assert.equal(await processOne(created + 9999), 'idle');
  assert.equal(await processOne(created + 10000), 'delivered');
  assert.equal(f.rows()[0].payload, null);
  assert.equal((await (await f.submit()).json()).mode, 'delivered');
  assert.equal(await processOne(created + 20000), 'idle');
  assert.equal(creates, 1);
});

test('outage has a fixed budget, a dead replay never starts it over', async t => {
  const f = fixture(t);
  await f.submit();
  const [{ created }] = f.rows();
  process.env.TWENTY_BASE_URL = 'https://crm.invalid';
  await assert.rejects(processOne(created));
  assert.equal(f.calls, 0);
  process.env.TWENTY_BASE_URL = 'http://127.0.0.1:3000';
  for (const offset of [0, 10000, 30000, 70000]) assert.equal(await processOne(created + offset), 'retry');
  assert.equal(await processOne(created + 150000), 'dead');
  assert.equal((await f.submit()).status, 502);
  assert.equal(await processOne(created + 300000), 'idle');
  assert.equal(f.calls, 5);
  assert.equal(f.rows()[0].payload, null);
});


function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'outbox-'));
  const file = join(dir, 'queue.sqlite');
  const env = process.env, original = globalThis.fetch;
  t.after(() => { process.env = env; globalThis.fetch = original; rmSync(dir, { recursive: true }); });
  process.env = { NODE_ENV: 'test', CRM_MODE: 'twenty-outbox', CRM_OUTBOX_PATH: file,
    CMS_CONTENT_MODE: 'published', CMS_API_URL: 'http://127.0.0.1:1337', CMS_READ_TOKEN: 'fixture',
    TWENTY_BASE_URL: 'http://127.0.0.1:3000', TWENTY_API_KEY: 'fixture' };
  const lead = { firstName: 'Synthetic', lastName: 'Test', email: 'test@example.invalid',
    message: 'Synthetic enquiry.', consent: true, sourcePath: '/', locale: 'en', submissionId: randomUUID() };
  const submit = (changes = {}) => POST({ request: new Request('http://localhost/api/leads', {
    method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...lead, ...changes }),
  }) });
  const state = { submit, file, lead, calls: 0, crm: () => { throw Error('offline'); } };
  globalThis.fetch = async (url, opts) => {
    if (url.port === '1337') return Response.json({ path: '/', locale: 'en', canonical: 'https://www.reallyenglish.com/' });
    state.calls++;
    return state.crm(url, opts);
  };
  state.rows = () => {
    const db = new DatabaseSync(file, { readOnly: true });
    try { return db.prepare('SELECT * FROM outbox').all(); } finally { db.close(); }
  };
  return state;
}

test('only validated synthetic requests are accepted, after durable insert', async t => {
  const f = fixture(t);
  for (const change of [{ consent: false }, { locale: 'fr' }, { email: 'test@example.org' }])
    assert.equal((await f.submit(change)).status, 400);
  assert.equal(existsSync(f.file), false);
  const responses = await Promise.all([f.submit(), f.submit()]);
  for (const response of responses) {
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { ok: true, mode: 'queued' });
  }
  assert.equal((await f.submit({ message: 'Different question.' })).status, 409);
  assert.equal(f.rows().length, 1);
  assert.equal(f.calls, 0);
  process.env.CRM_OUTBOX_PATH = 'relative.sqlite';
  assert.equal((await f.submit()).status, 502);
  process.env.CRM_OUTBOX_PATH = f.file;
  process.env.NODE_ENV = 'production';
  assert.equal((await f.submit()).status, 502);
});
test('separate worker processes recover an expired claim and verify local HTTP readback', async t => {
  const f = fixture(t);
  await f.submit();
  const db = new DatabaseSync(f.file);
  db.exec('UPDATE outbox SET attempts = 1, due = 0');
  db.close();
  let row, posts = 0;
  const server = createServer(async (req, res) => {
    if (req.method === 'POST') {
      posts++;
      let body = '';
      for await (const chunk of req) body += chunk;
      row = { ...JSON.parse(body), id: randomUUID() };
      res.writeHead(409).end(); // Competing create; only readback can confirm.
    } else {
      res.end(JSON.stringify({ data: { websiteLeads: row ? [row] : [] } }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  process.env.TWENTY_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  const run = () => promisify(execFile)(process.execPath, ['scripts/outbox-worker.mjs'], { timeout: 10000 });
  assert.equal((await run()).stdout.trim(), 'delivered');
  assert.equal((await run()).stdout.trim(), 'idle');
  assert.equal(posts, 1);
  assert.equal(f.rows()[0].attempts, 2);
  assert.equal(row.email, f.lead.email);
});

test('readback cannot silently replace the captured consent timestamp', async t => {
  const f = fixture(t);
  await f.submit();
  const [row] = f.rows();
  f.crm = () => Response.json({ data: { websiteLeads: [{ ...JSON.parse(row.payload), id: randomUUID(),
    dedupKey: row.key, payloadHash: row.hash, consentAt: new Date(0).toISOString() }] } });
  assert.equal(await processOne(), 'retry');
  assert.equal(f.calls, 1);
});

test('expired and corrupted payloads are scrubbed without sending', async t => {
  const f = fixture(t);
  await f.submit();
  await f.submit({ submissionId: randomUUID() });
  const db = new DatabaseSync(f.file);
  db.prepare('UPDATE outbox SET created = 0 WHERE key = ?').run(f.rows()[0].key);
  db.exec("UPDATE outbox SET payload = '{}' WHERE created > 0");
  db.close();
  assert.equal(await processOne(), 'dead');
  assert.ok(f.rows().every(row => row.state === 'dead' && row.payload === null));
  assert.equal(f.calls, 0);
});
