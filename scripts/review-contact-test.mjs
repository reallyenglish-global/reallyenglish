// Run after npm run build. Neither the browser nor SSR can reach a real relay.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { load } from 'cheerio';

const host = 'web.reallyenglish.com';
const origin = `https://${host}`;
const api = '/api/review-contact';
const paths = { en: '/contact-reallyenglish', 'zh-cn': '/zh-cn/contact-reallyenglish' };
const synthetic = { RE_REVIEW_CONTACT: 'synthetic' };
const id = 'G-' + '0'.repeat(10);
const calls = [];
const stub = `
  let count = 0;
  globalThis.fetch = async (url, options) => {
    process.send({ url, method: options.method, redirect: options.redirect,
      json: options.headers['Content-Type'], body: JSON.parse(options.body) });
    if (process.env.TEST_RETRY) return Response.json({ delivered: ++count > 1 });
    switch (++count) {
      case 2: return Response.json({ delivered: true }, { status: 202 });
      case 3: return Response.json({ delivered: false });
      case 4: return Response.json({ delivered: true, extra: true });
      case 5: throw Error('offline');
      case 6: return new Response('not JSON');
      default: return Response.json({ delivered: true });
    }
  };
`;

async function serve(options, test) {
  const child = fork('dist/server/entry.mjs', [], {
    execArgv: ['--import', 'data:text/javascript,' + encodeURIComponent(stub)],
    env: {
      HOST: '127.0.0.1', PORT: '0', CRM_MODE: 'demo', CMS_CONTENT_MODE: 'demo',
      RE_REVIEW_GA4: '1', RE_REVIEW_GA4_TEST_ID: id,
      BRAND_HOST_MAP: JSON.stringify({ [host]: 'reallyenglish', localhost: 'reallyenglish',
        [host + '.invalid']: 'reallyenglish' }), ...options,
    },
    stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
  });
  child.on('message', message => calls.push(message));
  const exit = once(child, 'exit');
  try {
    let log = '';
    for await (const chunk of child.stdout) {
      log += chunk;
      const port = log.match(/127\.0\.0\.1:(\d+)/)?.[1];
      if (!port) continue;
      return await test((path, body, headers = {}) => new Promise((resolve, reject) => {
        const method = body === undefined ? 'GET' : 'POST';
        const req = http.request({ hostname: '127.0.0.1', port, path, method,
          headers: { host, ...(method === 'POST' && { origin, 'content-type': 'application/json' }), ...headers },
        }, async res => {
          const chunks = [];
          for await (const chunk of res) chunks.push(chunk);
          resolve({ status: res.statusCode, contentType: res.headers['content-type'], body: Buffer.concat(chunks) });
        });
        req.on('error', reject).end(body);
      }));
    }
    assert.fail('Server exited before binding');
  } finally {
    child.kill();
    await exit;
  }
}

for (const flags of [{}, { RE_REVIEW_CONTACT: '1' }]) {
  await serve(flags, async request => {
    for (const path of Object.values(paths)) {
      const $ = load((await request(path)).body);
      assert.equal($('#review-contact').length, 0);
      assert.equal($('[data-review-analytics]').length, 1);
    }
  });
}
await serve(synthetic, async request => {
  for (const path of Object.values(paths)) {
    const { status, body } = await request(path);
    assert.equal(status, 200);
    const $ = load(body);
    assert.equal($('#review-contact').length, 1, path);
    assert.equal($('#review-contact [name], form, [data-review-analytics]').length, 0);
    assert.ok(!body.includes(id) && !body.includes('MirrorAnalytics.astro'));
    assert.equal($('#review-contact :is(input, textarea, select):not([autocomplete="off"])').length, 0);
    assert.equal($('#review-send:disabled').length, 1);
  }
  assert.equal(load((await request('/')).body)('[data-review-analytics]').length, 1);
});

const valid = { locale: 'en', topic: 'course', consent: true, submissionId: crypto.randomUUID() };
const json = JSON.stringify(valid);
await serve(synthetic, async request => {
  const result = await request(api, json);
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body), { delivered: true });
  assert.deepEqual(calls, [{ url: 'http://127.0.0.1:19371/submit', method: 'POST',
    redirect: 'error', json: 'application/json', body: valid }]);
  for (const body of ['null', '{', '[]', json + ' '.repeat(513), json.replace('{', '{"topic":"course",'),
    ...[{ consent: false }, { consent: 1 }, { locale: 'zh' }, { topic: ['course'] }, { topic: 'other' },
      { email: 'test@example.invalid' }, { submissionId: 'test' }, { submissionId: undefined },
    ].map(changes => JSON.stringify({ ...valid, ...changes }))]) {
    assert.ok((await request(api, body)).status >= 400);
  }
  for (const headers of [{ origin: origin + '.invalid' }, { origin: 'null' }, { 'content-type': 'text/plain' },
    { host: host + '.invalid' }, { host: 'localhost' }]) {
    assert.ok((await request(api, json, headers)).status >= 400);
  }
  assert.ok((await request(api + '?x=1', json)).status >= 400);
  assert.ok((await request(api)).status >= 400);
  assert.equal(calls.length, 1);
  for (let i = 0; i < 5; i++) assert.equal((await request(api, json)).status, 502);
  for (let i = 6; i < 12; i++) assert.equal((await request(api, json)).status, 200);
  assert.equal((await request(api, json)).status, 429);
});
assert.equal(calls.length, 12);
calls.length = 0;
for (const flags of [{}, { RE_REVIEW_CONTACT: 'true' }, { ...synthetic, CRM_MODE: 'disabled' },
  { ...synthetic, CMS_CONTENT_MODE: 'published' }, { ...synthetic, BRAND_HOST_MAP: '{}' }]) {
  await serve(flags, async request => assert.equal((await request(api, json)).status, 404));
}
assert.equal(calls.length, 0);

const { chromium } = await import(process.env.MIRROR_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  for (const [locale, path] of Object.entries(paths)) {
    await serve({ ...synthetic, TEST_RETRY: '1' }, async request => {
      const zh = locale === 'zh-cn';
      const topic = zh ? 'course' : 'partnership';
      const unexpected = [];
      const posts = [];
      for (const javaScriptEnabled of [false, true]) {
        const page = await browser.newPage({ javaScriptEnabled, serviceWorkers: 'block',
          viewport: { width: zh ? 320 : 1280, height: 800 } });
        page.setDefaultTimeout(3500);
        page.on('pageerror', error => unexpected.push(error.message));
        await page.route('**/*', async route => {
          const req = route.request();
          const url = new URL(req.url());
          if (url.origin !== origin || url.search || (req.method() === 'GET'
              ? url.pathname !== path && !url.pathname.startsWith('/_astro/')
              : req.method() !== 'POST' || url.pathname !== api)) {
            unexpected.push(req.url());
            return route.abort();
          }
          if (req.method() === 'POST') {
            posts.push({ body: req.postDataJSON(), headers: req.headers() });
            // Reject ambiguous or non-final receipts even if the last value looks successful.
            if (posts.length === 1) return route.fulfill({ status: 200, contentType: 'application/json',
              body: '{"delivered":false,"delivered":true}' });
            if (posts.length === 2) return route.fulfill({ status: 202, json: { delivered: true } });
          }
          const { status, contentType, body } = await request(url.pathname, req.postData() ?? undefined,
            req.method() === 'POST' ? { origin: req.headers().origin, 'content-type': req.headers()['content-type'] } : {});
          await route.fulfill({ status, contentType, body });
        });
        await page.goto(origin + path);
        const send = page.locator('#review-send');
        if (!javaScriptEnabled) {
          assert.ok(await send.isDisabled());
          assert.ok(await page.locator('#review-name').isDisabled());
          await page.close();
          continue;
        }
        assert.ok(await send.isEnabled(), 'script enables the test controls');
        const consent = page.locator('#review-consent');
        const email = page.locator('#review-email');
        const status = page.locator('#review-status');
        await page.selectOption('#review-topic', topic);
        const toggle = page.locator('.menu-toggle');
        const groups = page.locator('header .nav-group summary');
        const opened = page.locator('header details[open]');
        if (await toggle.isVisible()) await toggle.click();
        assert.equal(await groups.count(), 4);
        for (const item of await groups.all()) {
          await item.click();
          assert.equal(await opened.count(), 1);
          assert.ok(await item.evaluate(el => el.parentElement.open));
        }
        await groups.first().press('Enter');
        assert.equal(await opened.count(), 1);
        await page.locator('header .language summary').click();
        assert.equal(await opened.count(), 1);
        await page.locator('#review-title').click();
        assert.equal(await opened.count(), 0);
        if (await toggle.isVisible()) await toggle.click();
        await groups.first().click();
        await page.keyboard.press('Escape');
        assert.equal(await opened.count(), 0);
        assert.equal(await page.locator('#review-fill').count(), 0);
        assert.equal(await send.innerText(), zh ? '提交' : 'Submit');
        assert.doesNotMatch(await page.locator('#review-contact').innerText(), /示例|样例|\b(?:demo|sample|example)\b/i);
        assert.match(await page.locator('#review-notice').innerText(), zh ? /不会上传/ : /stay on this page/);
        assert.equal(await consent.isChecked(), false);
        assert.equal(await email.inputValue(), '');
        await email.fill('LOCAL_ONLY@example.invalid');
        for (const field of ['name', 'company', 'message']) {
          const input = page.locator('#review-' + field);
          assert.equal(await input.inputValue(), '');
          await input.fill('LOCAL_ONLY_' + field);
        }
        await send.click();
        assert.equal(await consent.getAttribute('aria-invalid'), 'true');
        await consent.check();
        await email.fill('LOCAL_ONLY@other.invalid');
        await send.click();
        assert.equal(await email.getAttribute('aria-invalid'), 'true');
        assert.match(await status.innerText(), /@example\.invalid/);
        assert.equal(posts.length, 0);
        await email.fill('LOCAL_ONLY@example.invalid');
        for (let attempt = 1; attempt <= 3; attempt++) {
          await send.click();
          await status.filter({ hasText: zh ? '重试' : 'try again' }).waitFor();
          assert.equal(posts.length, attempt);
        }
        await send.click();
        await status.filter({ hasText: zh ? '已确认' : 'confirmed' }).waitFor();
        assert.equal(posts.length, 4);
        const submissionId = posts[0].body.submissionId;
        assert.match(submissionId, /^[a-f0-9-]{14}4[a-f0-9-]{21}$/);
        for (const post of posts) {
          assert.deepEqual(post.body, { locale, topic, consent: true, submissionId });
          assert.equal(post.headers.referer, undefined);
        }
        assert.deepEqual(calls.map(call => call.body), posts.slice(2).map(post => post.body));
        assert.equal(page.url(), origin + path);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.ok(await page.evaluate(() => !localStorage.length && !sessionStorage.length));
        assert.deepEqual(unexpected, []);
        await page.close();
      }
    });
    calls.length = 0;
  }
} finally {
  await browser.close();
}
console.log('Review contact: SSR gates, strict relay contract and offline EN/ZH browser checks passed');
