import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { disposableQueue } from '../disposable-queue.mjs';

export async function verifyQueued({ start, ready, stop, root, astroEnv }) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.TWENTY_BASE_URL, 'http://127.0.0.1:3000');
  const base = 'http://127.0.0.1:4324';
  const { db, dir, close } = await disposableQueue();
  const env = { ...astroEnv, PORT: '4324', NODE_ENV: 'test', CRM_MODE: 'twenty-outbox-postgres',
    CRM_OUTBOX_SOCKET: dir, TEST_NOTICE_RECIPIENT: 'owner@example.invalid' };
  const run = async (file, changes = {}) => {
    const result = await promisify(execFile)(process.execPath, [`scripts/${file}.mjs`],
      { timeout: 30000, env: { ...process.env, ...env, ...changes } });
    return result.stdout.trim();
  };
  let app, browser;
  try {
    app = start(['dist/server/entry.mjs'], root, env, 'astro-queued');
    await ready(base + '/health', app);
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    for (const path of ['/contact-reallyenglish', '/zh-cn/contact-reallyenglish']) {
      await page.goto(base + path, { waitUntil: 'networkidle' });
      const email = `queue-${randomUUID()}@example.invalid`;
      const form = page.locator('[data-lead-form]');
      for (const [name, value] of Object.entries({ firstName: 'Synthetic', lastName: 'Test', email, companyName: 'Disposable CI only',
        message: 'Synthetic queue verification only.' })) await form.locator(`[name="${name}"]`).fill(value);
      await form.locator('[name="consent"]').check();
      const response = page.waitForResponse(r => r.url() === base + '/api/leads');
      await form.locator('button[type=submit]').click();
      const reply = await response;
      assert.equal(reply.status(), 202);
      assert.deepEqual(await reply.json(), { ok: true, mode: 'queued' });
      await page.locator('[data-form-status]').filter({ hasText: /Awaiting CRM|等待 CRM/ }).waitFor();
      assert.equal(await run('outbox-worker', { TWENTY_BASE_URL: 'http://127.0.0.1:1' }), 'retry');
      assert.equal(await run('test-notice'), 'idle');
      const pending = await db.query("SELECT due, key FROM outbox WHERE state='queued' AND attempts=1");
      assert.equal(pending.rowCount, 1);
      const { due, key } = pending.rows[0];
      await delay(Math.max(0, Number(due) - Date.now() + 50));
      assert.equal(await run('outbox-worker'), 'delivered');
      const url = new URL('/rest/websiteLeads', process.env.TWENTY_BASE_URL);
      url.searchParams.set('filter', `dedupKey[eq]:${key}`);
      const read = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${process.env.TWENTY_API_KEY}` } });
      assert.ok(read.ok);
      const rows = (await read.json()).data.websiteLeads;
      assert.equal(rows.length, 1);
      assert.ok(rows[0].email === email && rows[0].sourcePath === path && rows[0].dedupKey === key);
      assert.equal(await run('test-notice'), 'captured');
      assert.equal(await run('test-notice'), 'idle');
      const match = await db.query(`SELECT 1 FROM test_mailbox m JOIN outbox o USING(key,crm_id)
        WHERE key=$1 AND crm_id=$2 AND recipient=$3 AND o.payload IS NULL AND attempts=2`,
        [key, rows[0].id, env.TEST_NOTICE_RECIPIENT]);
      assert.equal(match.rowCount, 1);
    }
    console.log('PASS: EN + ZH browser -> PostgreSQL -> failed attempt -> Twenty readback -> test mailbox only');
  } finally {
    try { await browser?.close(); } finally {
      try { if (app) await stop(app); } finally { await close(); }
    }
  }
}
