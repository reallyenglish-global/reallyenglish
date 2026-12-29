import { lstatSync, realpathSync } from 'node:fs';
import { Client } from 'pg';
import type { Job } from './outbox.ts';

const role = 'twenty_synthetic';

async function local<T>(work: (db: Client) => Promise<T>) {
  const host = process.env.CRM_OUTBOX_SOCKET;
  if (process.env.CRM_MODE !== 'twenty-outbox-postgres' || !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
      !host || !host.startsWith('/') || host.includes(',') || realpathSync(host) !== host) throw Error('outbox_disabled');
  const dir = lstatSync(host);
  if (!dir.isDirectory() || dir.uid !== process.getuid?.() || (dir.mode & 0o077) ||
      !lstatSync(`${host}/.s.PGSQL.5432`).isSocket()) throw Error('private_socket_required');
  const db = new Client({ host, port: 5432, database: role, user: role, ssl: false,
    password: async () => { throw Error('password_not_supported'); },
    connectionTimeoutMillis: 2000, statement_timeout: 3000, options: '-c synchronous_commit=on' });
  // A disconnected idle client must not crash the web process.
  db.on('error', () => {});
  try {
    await db.connect();
    const check = await db.query(`SELECT 1 WHERE current_database() = $1 AND current_user = $1
      AND current_setting('cluster_name') = $1 AND current_setting('is_superuser') = 'off'
      AND inet_server_addr() IS NULL AND current_setting('port') = '5432'`, [role]);
    if (!check.rowCount) throw Error('synthetic_database_required');
    return await work(db);
  } finally { await db.end(); }
}

export function insert(key: string, hash: string, payload: string) {
  return local(async db => {
    const now = Date.now();
    await db.query(`INSERT INTO public.outbox(key, hash, payload, created, due) VALUES ($1,$2,$3,$4,$4)
      ON CONFLICT(key) DO NOTHING`, [key, hash, payload, now]);
    // A fresh statement sees the winner even when INSERT waited for another transaction.
    const { rows: [row] } = await db.query('SELECT hash, state FROM public.outbox WHERE key = $1', [key]);
    return row.hash === hash ? row.state : 'conflict';
  });
}

export function claim(now: number, cutoff: number, budget: number, leaseUntil: number) {
  return local(async db => {
    await db.query(`UPDATE public.outbox SET state = 'dead', payload = NULL WHERE state = 'queued'
      AND (created <= $1 OR (attempts >= $2 AND due <= $3))`, [cutoff, budget, now]);
    const { rows } = await db.query<Job>(`UPDATE public.outbox SET attempts = attempts + 1, due = $1
      WHERE key = (SELECT key FROM public.outbox WHERE state = 'queued' AND due <= $2
        AND attempts < $3 AND created > $4 ORDER BY due, key LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING key, hash, payload, attempts, created::float8 AS created`, [leaseUntil, now, budget, cutoff]);
    return rows[0];
  });
}

export function finish(key: string, attempts: number, state: string, next: number, crmId?: string) {
  return local(async db => {
    const result = await db.query(`UPDATE public.outbox SET state = $1, due = $2, crm_id = $5,
      payload = CASE WHEN $1 = 'queued' THEN payload END
      WHERE key = $3 AND state = 'queued' AND attempts = $4`, [state, next, key, attempts, crmId ?? null]);
    return result.rowCount === 1;
  });
}
// No SMTP or network transport. Commit the notification and its idempotency
// receipt in the same disposable database, independently of the CRM worker.
export async function captureNotice(recipient: string) {
  if (!/^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(recipient) || recipient.length > 254)
    throw Error('invalid_test_recipient');
  return local(async db => {
    const result = await db.query(`INSERT INTO public.test_mailbox(key,crm_id,recipient,message)
      SELECT o.key,o.crm_id,$1,'[TEST] Website enquiry verified in Twenty. Record: ' || o.crm_id
      FROM public.outbox o WHERE o.state = 'delivered'
        AND NOT EXISTS (SELECT 1 FROM public.test_mailbox m WHERE m.key = o.key)
      ORDER BY o.created,o.key LIMIT 1 FOR UPDATE OF o SKIP LOCKED
      ON CONFLICT(key) DO NOTHING`, [recipient]);
    return result.rowCount === 1 ? 'captured' : 'idle';
  });
}
