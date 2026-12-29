import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';

export async function disposableQueue() {
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const dir = mkdtempSync(join(tmpdir(), 'twenty-'));
  const data = join(dir, 'data');
  const role = 'twenty_synthetic';
  const env = { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir };
  const pg = (cmd, ...args) => execFileSync(join(bin, cmd), args, { env, cwd: dir });
  let db, started = false;
  async function close() {
    try { await db?.end(); } finally {
      if (started) pg('pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop');
      rmSync(dir, { recursive: true });
    }
  }
  try {
    assert.match(dir, /^\/[a-zA-Z0-9_./-]+$/);
    assert.ok(Buffer.byteLength(dir) < 90);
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
    return { db, dir, close };
  } catch (error) {
    await close();
    throw error;
  }
}
