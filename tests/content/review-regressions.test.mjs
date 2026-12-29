import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer as vite} from 'vite';

test('a seed request outside disposable CI stops before reading or publishing', async t => {
  const server = await vite({configFile:false,cacheDir:'node_modules/.vite-seed-test',optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false}});
  t.after(() => server.close());
  const {seedPublicContent} = await server.ssrLoadModule('/apps/cms/src/seed/public-site.ts');
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = {...previous,SEED_PUBLIC_CONTENT:'true',CMS_VERIFY_HOOK:'false'};
  await assert.rejects(seedPublicContent({db:{transaction(){assert.fail('unexpected DB access');}}}), /seed_requires_disposable_ci/);
});

// The transaction-aware adapter covers a footer-only change, including a fresh
// publication, a rejected repeat and a new disposable database for the new footer.
test('footer-only changes require a fresh disposable import', async () => {
  const {execFile} = await import('node:child_process');
  const {promisify} = await import('node:util');
  const {stdout} = await promisify(execFile)(process.execPath, ['scripts/seed-protection-test.mjs']);
  assert.match(stdout, /Footer-only conflict and fresh publication passed/);
});
