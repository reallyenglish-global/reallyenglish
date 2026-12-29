import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Astro supplies a virtual module and Vite resolves extensionless TS imports.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'astro:middleware') {
      return { shortCircuit: true, url: 'data:text/javascript,export const defineMiddleware = fn => fn' };
    }
    if (specifier.startsWith('.') && !specifier.endsWith('.ts') && /\/src\/(middleware|lib\/review)\.ts$/.test(context.parentURL)) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});
process.env.PUBLIC_CONTENT_MANIFEST = fileURLToPath(new URL('./redirect-fixture.json', import.meta.url));
delete process.env.BRAND_HOST_MAP;
delete process.env.RE_MIRROR_PREVIEW;
delete process.env.RE_CMS_SHELL;
const { onRequest } = await import('../src/middleware.ts');
hooks.deregister();

const downstream = new Response('page');
function request(path, method = 'GET', host = 'localhost:4321') {
  const url = new URL(path, `http://${host}`);
  const request = new Request(url, { method, headers: { host } });
  return onRequest({ url, request }, () => downstream);
}

test('keep campaign fields only on a configured redirect', async () => {
  const response = await request('/old?utm_source=mail&token=discard&utm_campaign=Spring%20Sale&mirror-preview=1&next=https://example.org');
  assert.equal(response.status, 301);
  assert.equal(response.headers.get('location'), '/new?utm_source=mail&utm_campaign=Spring+Sale');
});

test('HEAD keeps locale, status and encoded values without introducing new fields', async () => {
  const response = await request('/zh-cn/old?utm_medium=cpc&utm_content=A%26B&utm_term=C%2B%2B+中文', 'HEAD');
  assert.equal(response.status, 307);
  assert.equal(response.body, null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('location'), '/zh-cn/new?utm_medium=cpc&utm_content=A%26B&utm_term=C%2B%2B+%E4%B8%AD%E6%96%87');
});

test('drop ambiguous, unsafe and oversized values independently', async () => {
  for (const query of [
    'utm_source=x&%75tm_source=y', 'utm_source=%0D%0A', 'utm_source=https://example.org',
    'utm_source=%00', 'utm_source=+', 'utm_source=%FF', `utm_source=${'a'.repeat(129)}`,
    'utm_id=x&UTM_SOURCE=x&gclid=x&fbclid=x&brand=x',
  ]) {
    const response = await request(`/old?${query}&utm_term=keep`);
    assert.equal(response.headers.get('location'), '/new?utm_term=keep', query);
  }
  for (const path of ['/old', '/old?unknown=1', '/old?utm_source=']) {
    assert.equal((await request(path)).headers.get('location'), '/new');
  }
});

test('leave published destinations, non-matches, other hosts and POST to Astro', async () => {
  for (const args of [['/new?utm_source=x'], ['/old/'], ['/old', 'POST'], ['/old', 'GET', 'partner.localhost'], ['/old', 'GET', 'unknown.test']]) {
    assert.equal(await request(...args), downstream);
  }
});

test('reserve crawler endpoints only for localhost review', async () => {
  for (const path of ['/robots.txt', '/sitemap.xml']) assert.equal(await request(path), downstream);
  process.env.RE_MIRROR_PREVIEW = '1';
  try {
    const robots = await request('/robots.txt');
    assert.equal(robots.status, 200);
    assert.equal(await robots.text(), 'User-agent: *\nDisallow: /\n');
    assert.equal((await request('/robots.txt', 'HEAD')).body, null);
    const sitemap = await request('/sitemap.xml');
    assert.equal(sitemap.status, 404);
    assert.equal(sitemap.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(await request('/robots.txt', 'GET', '127.0.0.1'), downstream);
    assert.equal(await request('/new'), downstream);
  } finally {
    delete process.env.RE_MIRROR_PREVIEW;
  }
});

test('published shell crawler policy requires demo CRM and published mode', async () => {
  process.env.RE_CMS_SHELL = '1';
  process.env.CMS_CONTENT_MODE = 'published';
  delete process.env.CRM_MODE;
  assert.equal(await request('/robots.txt'), downstream);
  process.env.CRM_MODE = 'demo';
  assert.equal((await request('/sitemap.xml', 'HEAD')).status, 404);
  assert.equal(await request('/new?utm_campaign=mail'), downstream);
});
