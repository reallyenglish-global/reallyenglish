import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalJson } from './content/import-public-site.mjs';
import { normalizePage } from './content/normalize-page.mjs';
import { sha256 } from './ci/verify-cms.mjs';

// Strapi compiles extensionless TS imports to CommonJS; resolve only that sibling here.
const hooks = registerHooks({ resolve(id, context, next) {
  const result = next(id === './content-contract' ? `${id}.ts` : id, context);
  if (result.url.endsWith('.ts')) result.format = 'module-typescript';
  return result;
} });
const { seedPublicContent } = await import('../apps/cms/src/seed/public-site.ts');
hooks.deregister();
const dir = await mkdtemp(join(tmpdir(), 'seed-'));
const file = join(dir, 'manifest.json');
const report = join(dir, 'report.json');
const pages = ['en', 'ja'].map(lang => normalizePage(
  `<html lang="${lang}"><title>Sample</title><main class="body-container"><p>Example</p></main></html>`,
  `https://www.reallyenglish.com/${lang}`));
async function manifest(rows = pages, overrides = {}) {
  const body = { version: 1, technicalSuccess: true, pending: [], failed: [], inventoryIssues: [], excluded: [], pages: rows, ...overrides };
  await writeFile(file, JSON.stringify({ ...body, manifestHash: sha256(canonicalJson(body)) }));
}
Object.assign(process.env, { SEED_PUBLIC_CONTENT: 'true', CI: 'true', GITHUB_ACTIONS: 'true',
  CMS_VERIFY_HOOK: 'true', HOST: '127.0.0.1', DATABASE_CLIENT: 'postgres', DATABASE_HOST: '172.18.0.2',
  DATABASE_NAME: 'strapi', PUBLIC_CONTENT_MANIFEST: file, PUBLIC_CONTENT_SEED_REPORT: report });
delete process.env.DATABASE_URL;
delete process.env.DATABASE_SCHEMA;
// Synthetic Document Service + transaction boundary. Record every attempted mutation,
// including ones that would be rolled back, so rejection alone cannot pass the test.
function fixture() {
  let state = { brand: [], page: [], receipt: null };
  const writes = [];
  let locked = false;
  const app = {
    log: { info() {} }, writes, get state() { return state; },
    db: { async transaction(fn) {
      const before = structuredClone(state);
      try {
        return await fn({ trx: { async raw(sql) {
          if (sql.startsWith('LOCK TABLE')) {
            assert.match(sql, /SHARE ROW EXCLUSIVE MODE NOWAIT/);
            if (app.busy) throw Error('busy');
            locked = true; return;
          }
          assert(locked);
          return { rows: [{ host: '172.18.0.2', db: app.target ?? 'strapi', schema: 'public',
            brands: state.brand.length, pages: state.page.length }] };
        } } });
      } catch (e) { state = before; throw e; } finally { locked = false; }
    } },
    store() { return { get: () => state.receipt, set({ value }) { writes.push('receipt'); state.receipt = value; } }; },
    documents(uid) {
      const kind = uid.split('.')[1];
      return {
        findFirst: () => state[kind][0],
        findMany: ({ status }) => state[kind].filter(row => row.status === status),
        update() { writes.push('update'); throw Error('overwrite'); },
        create({ data }) {
          writes.push('create'); assert(locked);
          const documentId = `${kind}-${state[kind].length}`;
          const row = { ...structuredClone(data), documentId, status: 'draft' };
          if (kind === 'page') row.brand = data.brand.connect[0];
          state[kind].push(row);
          return row;
        },
        publish({ documentId }) {
          writes.push('publish'); assert(locked);
          if (app.failAt === documentId) throw Error('interrupted');
          const draft = state[kind].find(row => row.documentId === documentId);
          state[kind].push({ ...structuredClone(draft), status: 'published' });
        },
      };
    },
  };
  return app;
}
try {
  let calls = 0;
  await manifest([pages[0], { ...pages[1], contentHash: '0'.repeat(64) }]);
  await assert.rejects(seedPublicContent({ documents() { calls++; throw Error('unexpected DB access'); } }));
  assert.equal(calls, 0, 'invalid last page reached the DB');
  const withFooter = href => [{ ...pages[0], footer: { links: [], html: `<a href="${href}" rel="noopener noreferrer">Contact</a>` } }];
  const publishedFooter = app => app.state.page.find(row => row.status === 'published').footer.html;
  const initial = fixture();
  const oldRows = withFooter('/old'), newRows = withFooter('/new');
  await manifest(oldRows);
  await seedPublicContent(initial);
  assert.equal(publishedFooter(initial), oldRows[0].footer.html);
  initial.writes.length = 0;
  await manifest(newRows);
  await assert.rejects(seedPublicContent(initial), /seed_conflict/);
  assert.deepEqual(initial.writes, []);
  assert.equal(publishedFooter(initial), oldRows[0].footer.html);
  const replacement = fixture();
  await seedPublicContent(replacement);
  assert.equal(publishedFooter(replacement), newRows[0].footer.html);
  console.log('Footer-only conflict and fresh publication passed');
  await manifest();
  const legacy = fixture();
  legacy.state.brand.push({ documentId: 'manual' });
  await assert.rejects(seedPublicContent(legacy));
  assert.deepEqual(legacy.writes, [], 'existing brand must not be updated');

  const app = fixture();
  app.busy = true;
  await assert.rejects(seedPublicContent(app), /busy/);
  app.busy = false;
  app.target = 'other';
  await assert.rejects(seedPublicContent(app), /seed_target_mismatch/);
  app.target = 'strapi';
  assert.deepEqual(app.writes, []);
  app.failAt = 'page-2';
  await assert.rejects(seedPublicContent(app), /interrupted/);
  assert.equal(app.state.page.length, 0);
  assert.equal(app.state.brand.length, 0);
  assert.equal(app.state.receipt, null);
  app.failAt = null;
  await seedPublicContent(app);
  assert.equal(app.state.page.length, 4);
  assert.equal(app.state.brand.length, 2);
  assert(app.state.receipt);
  app.writes.length = 0;
  await seedPublicContent(app);
  assert.deepEqual(app.writes, []);
  const summary = JSON.parse(await readFile(report, 'utf8'));
  assert.equal(summary.status, 'unchanged');
  assert.equal(summary.routes, 2);
  assert(!JSON.stringify(summary).includes('Sample'));
  const original = structuredClone(app.state);
  for (const edit of [
    x => { x.page[0].contentHtml = '<p>Draft</p>'; },
    x => { x.page[1].title = 'Published'; },
    x => { x.page[2].heroTitle = 'Metadata'; },
    x => { x.page[3].brand.documentId = 'different'; },
    x => { x.page.pop(); },
    x => { x.brand.pop(); },
    x => { x.brand[0].primaryColor = '#fff'; },
    x => { x.page = []; x.brand = []; },
    x => { x.receipt = null; },
  ]) {
    Object.assign(app.state, structuredClone(original));
    edit(app.state);
    const before = structuredClone(app.state);
    await assert.rejects(seedPublicContent(app), /seed_conflict/);
    assert.deepEqual(app.state, before);
    assert.deepEqual(app.writes, []);
  }
  Object.assign(app.state, original);
  await manifest([pages[0], { ...pages[1], title: 'New source' }]);
  await assert.rejects(seedPublicContent(app), /seed_conflict/);
  assert.deepEqual(app.writes, []);
  for (const invalid of [ { source: { ...pages[1].source, rawHash: 'bad' } }, { footer: { html: '<script>x</script>', links: [] } },
    { navigation: [{ text: 'x', href: 'javascript:foo' }] }, { contentHash: 'a'.repeat(64) }, pages[0] ]) {
    await manifest([pages[0], { ...pages[1], ...invalid }]);
    await assert.rejects(seedPublicContent({}), /invalid_seed_manifest/);
  }
  await manifest();
  await writeFile(file, (await readFile(file, 'utf8')).replace('Sample', 'Changed'));
  await assert.rejects(seedPublicContent({}), /invalid_seed_manifest/);
  process.env.DATABASE_SCHEMA = 'other';
  await assert.rejects(seedPublicContent({}), /seed_requires_disposable_ci/);
  delete process.env.DATABASE_SCHEMA;
  process.env.CMS_VERIFY_HOOK = 'false';
  await assert.rejects(seedPublicContent({}), /seed_requires_disposable_ci/);
  delete process.env.SEED_PUBLIC_CONTENT;
  await seedPublicContent({});
  console.log('Seed protection passed (synthetic database adapter)');
} finally {
  await rm(dir, { recursive: true, force: true });
}
