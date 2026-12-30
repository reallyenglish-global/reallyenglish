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
const trialPath = path => path.replace('/contact-reallyenglish', '/individual-org-direct');
const intent = '?intent=trial';
const help = ['https://learning.re/help/topics/login', 'https://learning.re/feedback/new'];
const synthetic = { RE_REVIEW_CONTACT: 'synthetic' };
const id = 'G-' + '0'.repeat(10);
const calls = [];
const stub = `
  let count = 0;
  globalThis.fetch = async (url, options) => {
    // HTTP and IPC are separate streams. Do not return the stub receipt until
    // the parent has recorded this request, even on a busy CI worker.
    await new Promise(resolve => {
      process.once('message', resolve);
      process.send({ url, method: options.method, redirect: options.redirect,
        json: options.headers['Content-Type'], body: JSON.parse(options.body) });
    });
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
  child.on('message', message => {
    calls.push(message);
    child.send('recorded');
  });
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
      assert.equal($('[data-review-analytics]').length, 0);
      const trial = load((await request(trialPath(path))).body);
      assert.equal(trial('main .trial-button').attr('href'), path);
      assert.equal(trial('[data-review-analytics]').length, 0);
      for (const page of [trial, load((await request(path + intent)).body)]) {
        assert.equal(page('#review-contact, a[href*="intent="], main a[href^="https://learning.re/"]').length, 0);
      }
    }
  });
}
await serve(synthetic, async request => {
  for (const path of Object.values(paths)) {
    const { status, body } = await request(path);
    assert.equal(status, 200);
    const $ = load(body);
    assert.equal($('#review-contact').length, 1, path);
    assert.match($('#review-title').text(), path === paths.en ? /test/i : /测试/);
    assert.equal($('#review-send').text(), path === paths.en ? 'Submit test topic' : '提交测试主题');
    assert.equal($('#review-contact [name], form, [data-review-analytics]').length, 0);
    assert.ok(!body.includes(id) && !body.includes('MirrorAnalytics.astro'));
    assert.equal($('#review-contact :is(input, textarea, select):not([autocomplete="off"])').length, 0);
    assert.equal($('#review-send:disabled').length, 1);
    const trial = load((await request(trialPath(path))).body);
    assert.equal(trial('main .trial-button').attr('href'), path + intent);
    assert.match(trial('main .trial-button').text(), path === paths.en ? /test/i : /测试/);
    assert.match(trial('main').text(), path === paths.en ? /school or employer/ : /学校或雇主/);
    for (const page of [$, trial]) {
      const official = page('main a[data-official-contact]');
      assert.equal(official.attr('href'), 'https://www.reallyenglish.com' + path);
      assert.equal(official.attr('referrerpolicy'), 'no-referrer');
      assert.equal(official.closest('[role=form]').length, 0);
      assert.equal(page('meta[name=robots]').attr('content'), 'noindex,nofollow');
      assert.equal(page('[data-review-analytics]').length, 0);
      for (const href of help) {
        const link = page(`main a[href="${href}"]`);
        assert.equal(link.length, 1);
        assert.equal(link.attr('referrerpolicy'), 'no-referrer');
        assert.equal(link.attr('rel'), 'noreferrer');
      }
    }
  }
  for (const prefix of ['/ms-my', '/vi-vn']) {
    const path = prefix + paths.en;
    const trial = load((await request(trialPath(path))).body);
    assert.equal(trial('main .trial-button').attr('href'), path);
    assert.equal(trial('[data-review-analytics]').length, 0);
    assert.equal(load((await request(path + intent)).body)('#review-contact').length, 0);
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
      { topic: 'Trial' }, { topic: 'trial ' }, { topic: ['trial'] }, { topic: 'trial', consent: false },
      { topic: 'trial', intent: 'trial' }, { topic: 'trial', locale: 'ms-my' },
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
  for (const locale of Object.keys(paths)) {
    for (const topic of ['trial', 'course', 'partnership']) {
      const payload = { ...valid, locale, topic, submissionId: crypto.randomUUID() };
      assert.equal((await request(api, JSON.stringify(payload))).status, 200, `${locale}: ${topic}`);
      assert.deepEqual(calls.at(-1).body, payload);
    }
  }
  assert.equal((await request(api, json)).status, 429);
});
assert.equal(calls.length, 12);
calls.length = 0;
for (const flags of [{}, { RE_REVIEW_CONTACT: 'true' }, { ...synthetic, CRM_MODE: 'disabled' },
  { ...synthetic, CMS_CONTENT_MODE: 'published' }, { ...synthetic, BRAND_HOST_MAP: '{}' }]) {
  await serve(flags, async request => assert.equal((await request(api, json)).status, 404));
}
assert.equal(calls.length, 0);

const invalidIntents = ['?intent=Trial', '?intent=trial%20', '?intent=other', '?intent=',
  '?intent=trial&intent=trial', '?intent=other&intent=trial', '?intent=trial&intent='];
const mixed = '?extra=LOCAL_QUERY&intent=trial';
const documents = new Set(Object.values(paths).flatMap(path => [trialPath(path), path, path + intent,
  path + mixed, ...invalidIntents.map(search => path + search)]));

async function fillLocalFields(page) {
  const email = page.locator('#review-email');
  assert.equal(await email.inputValue(), '');
  await email.fill('LOCAL_ONLY@example.invalid');
  for (const field of ['name', 'company', 'message']) {
    const input = page.locator('#review-' + field);
    assert.equal(await input.inputValue(), '');
    await input.fill('LOCAL_ONLY_' + field);
  }
}

async function trialFlow(page, locale, path, posts) {
  const zh = locale === 'zh-cn';
  const other = zh ? 'en' : 'zh-cn';
  const topic = page.locator('#review-topic');
  const consent = page.locator('#review-consent');
  const inline = page.locator('main a[lang]');
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  async function checkSelection(value) {
    assert.equal(await topic.inputValue(), value);
    assert.equal(await consent.isChecked(), false);
    const suffix = value === 'trial' ? intent : '';
    assert.equal(await inline.getAttribute('href'), paths[other] + suffix);
    for (const [lang, target] of Object.entries(paths)) {
      assert.equal(await page.locator(`.language-menu a[lang="${lang}"]`).getAttribute('href'), target + suffix);
    }
    assert.equal(await page.locator('a[href*="LOCAL_QUERY"], .language-menu a:not([lang=en],[lang=zh-cn])[href*="?"]').count(), 0);
  }
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(origin + trialPath(path));
  await fits();
  const cta = page.locator('main .trial-button');
  assert.ok(await cta.isVisible());
  assert.ok(await cta.evaluate(a => a.getBoundingClientRect().bottom <= innerHeight));
  for (const href of help) assert.ok(await page.locator(`main a[href="${href}"]`).isVisible());
  await cta.press('Enter');
  await page.waitForURL(origin + path + intent);
  await checkSelection('trial');
  await fits();
  await inline.focus();
  for (const href of ['https://www.reallyenglish.com' + path, ...help]) {
    await page.keyboard.press('Tab');
    const focused = page.locator('a:focus-visible');
    assert.equal(await focused.getAttribute('href'), href);
    assert.ok(await focused.isVisible());
    assert.ok(await focused.evaluate(a => {
      const rect = a.getBoundingClientRect();
      return getComputedStyle(a).outlineStyle !== 'none' && rect.height >= 44 && rect.width > 0
        && rect.left >= 0 && rect.right <= innerWidth;
    }));
  }
  await page.keyboard.press('Tab');
  assert.ok(await topic.evaluate(el => el === document.activeElement));
  await fillLocalFields(page);
  await consent.check();
  const cancel = page.getByRole('button', { name: zh ? '取消试用申请' : 'Cancel trial request' });
  assert.ok(await cancel.isVisible(), 'explicit trial cancellation');
  await cancel.press('Enter');
  assert.ok(await topic.evaluate(el => el === document.activeElement));
  await checkSelection('course');
  assert.equal(page.url(), origin + path);
  assert.equal(await cancel.isVisible(), false);
  assert.equal(await page.inputValue('#review-message'), 'LOCAL_ONLY_message');
  await topic.selectOption('trial');
  await checkSelection('trial');
  await consent.check();
  await topic.selectOption('partnership');
  await checkSelection('partnership');
  assert.equal(page.url(), origin + path);
  await inline.click();
  await page.waitForURL(origin + paths[other]);
  assert.equal(await topic.inputValue(), 'course');
  for (const search of invalidIntents) {
    await page.goto(origin + path + search);
    await checkSelection('course');
  }
  await page.goto(origin + path + mixed);
  await checkSelection('trial');
  await consent.check();
  await inline.click();
  await page.waitForURL(origin + paths[other] + intent);
  assert.equal(await topic.inputValue(), 'trial');
  assert.equal(await consent.isChecked(), false);
  await page.locator('header .language summary').click();
  await page.locator(`.language-menu a[lang="${locale}"]`).click();
  await page.waitForURL(origin + path + intent);
  await checkSelection('trial');
  await fillLocalFields(page);
  await page.fill('#review-message', 'LOCAL_ONLY_trial');
  await page.click('#review-send');
  assert.equal(await consent.getAttribute('aria-invalid'), 'true');
  assert.equal(posts.length, 4);
  await consent.check();
  await page.click('#review-send');
  await page.locator('#review-status').filter({ hasText: zh ? '已确认' : 'confirmed' }).waitFor();
  assert.equal(posts.length, 5);
  const { body, headers } = posts.at(-1);
  assert.deepEqual(body, { locale, topic: 'trial', consent: true, submissionId: body.submissionId });
  assert.equal(headers.referer, undefined);
  assert.deepEqual(calls.at(-1).body, body);
  await fits();

  await topic.selectOption('partnership');
  await checkSelection('partnership');
  assert.equal(await page.inputValue('#review-message'), 'LOCAL_ONLY_trial');
  await consent.check();
  await page.click('#review-send');
  await page.locator('#review-status').filter({ hasText: zh ? '已确认' : 'confirmed' }).waitFor();
  assert.equal(posts.length, 6);
  const changed = posts.at(-1).body;
  assert.deepEqual(changed, { locale, topic: 'partnership', consent: true, submissionId: changed.submissionId });
  assert.notEqual(changed.submissionId, body.submissionId);
  assert.deepEqual(calls.at(-1).body, changed);
}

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
          const allowedGet = req.isNavigationRequest() ? documents.has(url.pathname + url.search)
            : !url.search && url.pathname.startsWith('/_astro/');
          if (url.origin !== origin || (req.method() === 'GET' ? !allowedGet
              : req.method() !== 'POST' || url.pathname !== api || url.search)) {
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
          const { status, contentType, body } = await request(url.pathname + url.search, req.postData() ?? undefined,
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
        assert.equal(await page.inputValue('#review-topic'), 'course');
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
        assert.equal(await send.innerText(), zh ? '提交测试主题' : 'Submit test topic');
        assert.doesNotMatch(await page.locator('#review-contact').innerText(), /示例|样例|\b(?:demo|sample|example)\b/i);
        assert.match(await page.locator('#review-notice').innerText(), zh ? /不会上传/ : /stay on this page/);
        assert.equal(await consent.isChecked(), false);
        await fillLocalFields(page);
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
        await trialFlow(page, locale, path, posts);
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
console.log('Review contact: SSR gates, strict relay contract and offline EN/ZH trial, learner help and contact checks passed');
