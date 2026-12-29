import { DatabaseSync } from 'node:sqlite';
import { dirname, isAbsolute } from 'node:path';
import { lstatSync } from 'node:fs';
import { identity, deliverTwenty } from '../pages/api/leads.ts';

type Payload = Parameters<typeof identity>[0];

function open() {
  const path = process.env.CRM_OUTBOX_PATH;
  if (process.env.CRM_MODE !== 'twenty-outbox' || !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
      !path || !isAbsolute(path)) throw Error('outbox_disabled');
  const dir = lstatSync(dirname(path));
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!dir.isDirectory() || dir.uid !== process.getuid?.() || (dir.mode & 0o077) ||
      (file && (!file.isFile() || file.nlink !== 1))) throw Error('private_directory_required');
  const db = new DatabaseSync(path, { timeout: 1000 });
  try {
    db.exec(`PRAGMA synchronous = FULL;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS outbox (
        key TEXT PRIMARY KEY, hash TEXT NOT NULL, payload TEXT, created INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL
      ) STRICT;`);
    return db;
  } catch (error) { db.close(); throw error; }
}

export function enqueue(payload: Payload) {
  const { dedupKey, payloadHash } = identity(payload);
  const db = open();
  try {
    const now = Date.now();
    db.prepare(`INSERT INTO outbox(key, hash, payload, created, due) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(key) DO NOTHING`).run(dedupKey, payloadHash, JSON.stringify(payload), now, now);
    const row = db.prepare('SELECT hash, state FROM outbox WHERE key = ?').get(dedupKey)!;
    return row.hash === payloadHash ? row.state : 'conflict';
  } finally { db.close(); }
}

const maxAttempts = 5;
const leaseMs = 60_000;
const retentionMs = 86_400_000;

type Job = { key: string; hash: string; created: number; attempts: number; payload: string };

function verifiedPayload(job: Job) {
  try {
    const payload: Payload = JSON.parse(job.payload);
    const { dedupKey, payloadHash } = identity(payload);
    if (dedupKey === job.key && payloadHash === job.hash && payload.consent === true &&
        payload.consentVersion === 'website-enquiry-v1' && payload.brandSlug === 'reallyenglish' &&
        String(payload.email).endsWith('@example.invalid')) return payload;
  } catch { /* Corrupt jobs must never reach the CRM or logs. */ }
}

export async function processOne(now = Date.now()) {
  const db = open();
  try {
    // Expire abandoned leases at the budget and never send stale enquiries.
    db.prepare(`UPDATE outbox SET state = 'dead', payload = NULL WHERE state = 'queued'
      AND (created <= ? OR (attempts >= ? AND due <= ?))`).run(now - retentionMs, maxAttempts, now);
    const url = new URL(process.env.TWENTY_BASE_URL ?? '');
    if (!['127.0.0.1', '[::1]'].includes(url.hostname) || !['http:', 'https:'].includes(url.protocol) ||
        url.username || url.password || url.search || url.hash || !process.env.TWENTY_API_KEY ||
        (process.env.TWENTY_LEAD_OBJECT_API_NAME ?? 'websiteLeads') !== 'websiteLeads') throw Error('local_crm_required');

    // One autocommitted claim. Never hold a transaction during HTTP. Attempt
    // number fences a late worker from overwriting a newer lease's outcome.
    const job = db.prepare(`UPDATE outbox SET attempts = attempts + 1, due = ?
      WHERE key = (SELECT key FROM outbox WHERE state = 'queued' AND due <= ? AND attempts < ?
        ORDER BY due, key LIMIT 1) RETURNING *`).get(now + leaseMs, now, maxAttempts) as Job | undefined;
    if (!job) return 'idle';
    const payload = verifiedPayload(job);
    const status = payload ? (await deliverTwenty(payload, new Date(job.created).toISOString())).status : 409;
    const state = status === 202 ? 'delivered' : status === 409 || job.attempts >= maxAttempts ? 'dead' : 'queued';
    const next = now + 10_000 * 2 ** (job.attempts - 1);
    const result = db.prepare(`UPDATE outbox SET state = ?, due = ?, payload = CASE WHEN ? = 'queued' THEN payload END
      WHERE key = ? AND state = 'queued' AND attempts = ?`).run(state, next, state, job.key, job.attempts);
    if (!result.changes) return 'superseded';
    return state === 'queued' ? 'retry' : state;
  } finally { db.close(); }
}
