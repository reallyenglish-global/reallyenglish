// Built SSR, synthetic configuration only. Never forward a browser request to its URL.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'cheerio';

const host = 'web.reallyenglish.com';
const origin = `https://${host}`;
const id = 'G-' + '0'.repeat(10);
const enabled = { RE_REVIEW_GA4: '1', RE_REVIEW_GA4_TEST_ID: id };
const panel = '[data-review-analytics]';

async function serve(options, test) {
  const child = spawn(process.execPath, ['dist/server/entry.mjs'], {
    env: {
      HOST: '127.0.0.1', PORT: '0', CRM_MODE: 'demo', CMS_CONTENT_MODE: 'demo',
      BRAND_HOST_MAP: JSON.stringify({
        [host]: 'reallyenglish', localhost: 'reallyenglish', 'www.reallyenglish.com': 'reallyenglish',
        [host + '.invalid']: 'reallyenglish',
      }),
      ...options,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = once(child, 'exit');
  try {
    let log = '';
    for await (const chunk of child.stdout) {
      log += chunk;
      const port = log.match(/127\.0\.0\.1:(\d+)/)?.[1];
      if (!port) continue;
      function get(path, domain = host, headers = {}) {
        return new Promise((resolve, reject) => {
          http.get({ hostname: '127.0.0.1', port, path, headers: { host: domain, ...headers } }, async res => {
            const chunks = [];
            for await (const part of res) chunks.push(part);
            resolve({ status: res.statusCode, contentType: res.headers['content-type'], body: Buffer.concat(chunks) });
          }).on('error', reject);
        });
      }
      return await test(get);
    }
    assert.fail('Server exited before binding');
  } finally {
    child.kill();
    await exit;
  }
}

function inactive(response) {
  assert.equal(load(response.body)(panel).length, 0);
  assert.ok(!response.body.includes(id));
  assert.ok(!response.body.includes('googletagmanager.com'));
  assert.ok(!response.body.includes('MirrorAnalytics.astro'));
}

for (const options of [
  {}, { RE_REVIEW_GA4_TEST_ID: id }, { RE_REVIEW_GA4: '1' },
  { ...enabled, RE_REVIEW_GA4: 'true' }, { ...enabled, RE_REVIEW_GA4_TEST_ID: id + '&x' },
  { ...enabled, CRM_MODE: 'disabled' }, { ...enabled, CMS_CONTENT_MODE: 'published' },
  { ...enabled, BRAND_HOST_MAP: JSON.stringify({ [host]: 'partner-demo' }) },
]) {
  await serve(options, async get => {
    const response = await get('/');
    assert.equal(response.status, options.CMS_CONTENT_MODE === 'published' ? 503 : 200);
    inactive(response);
  });
}
await serve({ ...enabled, RE_MIRROR_PREVIEW: '1' }, async get => {
  for (const domain of ['localhost', host + '.invalid', host + ':8443', 'www.reallyenglish.com']) {
    const ordinary = await get('/', domain);
    assert.equal(ordinary.status, 200);
    inactive(ordinary);
    inactive(await get('/?mirror-preview=1', domain));
  }
  inactive(await get('/?email=private'));
  inactive(await get('/', host, { DNT: '1' }));
  inactive(await get('/', host, { 'Sec-GPC': '1' }));
  const labels = new Set();
  for (const prefix of ['', '/zh-cn', '/ms-my', '/vi-vn']) {
    inactive(await get(prefix + '/individual-org-direct'));
    inactive(await get(prefix + '/contact-reallyenglish'));
  }
  for (const path of ['/', '/zh-cn', '/ms-my', '/vi-vn']) {
    const response = await get(path);
    assert.equal(response.status, 200);
    const $ = load(response.body);
    assert.equal($(panel).attr('data-review-analytics'), id, `eligible preview: ${path}`);
    assert.ok($(panel).text().includes('Google Analytics'));
    labels.add($(panel).find('[data-accept]').text());
    assert.equal($('script[src*="google"]').length, 0);
  }
  assert.equal(labels.size, 4);
});

const dir = await mkdtemp(join(tmpdir(), 'analytics-test-'));
try {
  const lines = count => Array(count).fill('Example');
  await writeFile(join(dir, 'portuguese.json'), JSON.stringify({
    hero: lines(2), what: lines(5), how: lines(3), app: lines(2), values: lines(3), benefits: Array(4).fill(lines(2)),
    partners: 'Example', mission: 'Example', phone: '123', email: 'test@example.invalid', address: 'Example', copyright: 'Example',
  }));
  await serve({ ...enabled, RE_REVIEW_PORTUGUESE: dir }, async get => {
    const $ = load((await get('/pt/')).body);
    assert.equal($(panel).attr('data-locale'), 'pt');
    assert.equal($(panel).find('[data-reject]').text(), 'Recusar');
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}
console.log('Review analytics: SSR eligibility, isolation and locales passed');

async function exercise(browser, get, on) {
  const requests = [];
  const errors = [];
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const tag = `https://www.googletagmanager.com/gtag/js?id=${id}`;
  const alternate = 'https://partner.invalid';
  let replayScope;
  let replayForm = false;
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    // Also replay the eligible HTML on an ineligible origin to exercise the client gate.
    if ([origin, alternate].includes(url.origin) && req.method() === 'GET') {
      const response = await get(url.pathname + url.search);
      if (replayScope && req.resourceType() === 'document') {
        response.body = response.body.toString().replace('reallyenglish:demo:demo', replayScope);
      }
      if (replayForm && req.resourceType() === 'document') {
        response.body = response.body.toString().replace('</main>', '<form action="/api/leads"><input name="email"></form></main>');
      }
      return route.fulfill(response);
    }
    requests.push([req.url(), req.headers().referer]);
    if (req.url() !== tag) return route.abort();
    return route.fulfill({ contentType: 'text/javascript', body: `
      window.stubLoaded = true;
      document.cookie = '_ga=stub; Path=/; Secure';
      document.cookie = '_ga_${id.slice(2)}=stub; Path=/; Secure';
      addEventListener('pagehide', () => sessionStorage.disabled = String(window['ga-disable-${id}']));
    ` });
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    if (sessionStorage.signal === 'gpc') Object.defineProperty(navigator, 'globalPrivacyControl', { value: true });
    if (sessionStorage.signal === 'dnt') Object.defineProperty(navigator, 'doNotTrack', { value: '1' });
    if (sessionStorage.signal === 'blocked') Object.defineProperty(window, 'localStorage', { get() { throw Error(); } });
  });
  page.setDefaultTimeout(4000);
  page.on('pageerror', error => errors.push(error.message));
  const goto = (path = '/') => page.goto(origin + path);
  const commands = () => page.evaluate(() => (window.dataLayer || []).map(args => Array.from(args)));
  const settings = page.getByRole('button', { name: 'Analytics settings' });
  const accept = page.getByRole('button', { name: 'Allow', exact: true });
  const reject = page.getByRole('button', { name: 'Decline' });
  const quiet = async () => {
    assert.deepEqual(await commands(), []);
    assert.deepEqual(requests, []);
    assert.equal(await page.locator('script[src*="google"]').count(), 0);
  };
  try {
    await goto();
    await quiet();
    if (!on) {
      assert.equal(await page.locator(panel).count(), 0);
      return;
    }
    assert.ok(await accept.isVisible() && await reject.isVisible(), 'offer equal choices before loading Google');
    assert.equal((await accept.boundingBox()).width, (await reject.boundingBox()).width);
    await reject.click();
    await page.reload();
    assert.ok(await settings.isVisible() && !await accept.isVisible());
    await quiet();
    await settings.click();
    await accept.click();
    await page.waitForFunction(() => window.stubLoaded);
    await settings.click();
    await accept.click();
    assert.deepEqual(requests, [[tag, undefined]]);
    const calls = await commands();
    assert.deepEqual(calls.map(c => c[0]), ['consent', 'consent', 'js', 'config', 'event']);
    const denied = { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
    assert.deepEqual(calls[0], ['consent', 'default', denied]);
    assert.deepEqual(calls[1], ['consent', 'update', { ...denied, analytics_storage: 'granted' }]);
    const params = { page_location: origin + '/review/home', page_title: 'home', page_referrer: '', language: 'en' };
    assert.deepEqual(calls[3], ['config', id, {
      ...params, send_page_view: false, cookie_domain: 'none', cookie_flags: 'SameSite=Lax;Secure',
      allow_google_signals: false, allow_ad_personalization_signals: false,
    }]);
    assert.deepEqual(calls[4], ['event', 'page_view', params]);
    await page.reload();
    await page.waitForFunction(() => window.stubLoaded);
    assert.equal((await commands()).filter(([name]) => name === 'event').length, 1);
    assert.equal(requests.length, 2);
    await goto('/ms-my');
    await page.waitForFunction(() => window.stubLoaded);
    await page.evaluate(() => {
      document.title = 'private name';
      // Keep clicks in this document to examine the complete queue.
      document.addEventListener('click', event => event.preventDefault());
      // Selecting the page's current language must not count as a switch.
      document.querySelector('.language a[lang=ms-my]').click();
    });
    assert.deepEqual((await commands()).filter(([name]) => name === 'event').map(([, event]) => event), ['page_view']);
    await page.evaluate(() => {
      for (const selector of ['.language a[lang=en]', 'main a[href$="/individual-org-direct"]',
        '.contact-link', 'main a[href$="/courses"]']) {
        const link = document.querySelector(selector);
        link.textContent = 'private name';
        link.click();
      }
      for (const href of ['mailto:private@example.invalid', '/api/leads', '/ms-my/courses?private',
        '/ms-my/courses#private', 'https://other.invalid/ms-my/courses', '/ms-my/courses']) {
        const link = document.createElement('a');
        link.href = href;
        document.querySelector('main').append(link);
        link.click();
      }
      const link = document.querySelector('.contact-link');
      link.href += '?private';
      link.click();
    });
    const events = (await commands()).filter(([name]) => name === 'event');
    assert.deepEqual(events, ['page_view', 'language_switch', 'trial_click', 'contact_click', 'course_click']
      .map(name => ['event', name, { ...params, language: 'ms-my' }]));
    await goto('/vi-vn/courses');
    await page.waitForFunction(() => window.stubLoaded);
    assert.deepEqual((await commands()).at(-1), ['event', 'page_view', {
      ...params, page_title: 'courses', page_location: origin + '/review/courses', language: 'vi-vn',
    }]);
    assert.deepEqual(requests, Array(4).fill([tag, undefined]));
    requests.length = 0;
    // Enter from a different document to force a full load for fragment checks.
    await goto('/#private');
    await quiet();
    await goto('/?token=private');
    await quiet();
    await page.goto(origin + '/', { referer: origin + '/?private' });
    await quiet();
    for (const signal of ['gpc', 'dnt', 'blocked']) {
      await page.evaluate(value => { sessionStorage.signal = value; }, signal);
      await goto();
      await quiet();
      assert.ok(!await accept.isVisible());
    }
    await page.evaluate(() => delete sessionStorage.signal);
    for (replayScope of ['partner-demo:demo:demo', 'reallyenglish:published:demo', 'reallyenglish:demo:disabled']) {
      await goto();
      await quiet();
      assert.ok(!await settings.isVisible());
    }
    replayScope = undefined;
    replayForm = true;
    await goto();
    assert.equal(await page.locator('form[action="/api/leads"]').count(), 1);
    await quiet();
    replayForm = false;
    await page.goto(alternate + '/');
    assert.ok(!await page.locator(panel).isVisible());
    await quiet();
    await goto();
    await page.waitForFunction(() => window.stubLoaded);
    assert.deepEqual(requests, [[tag, undefined]]);
    requests.length = 0;
    await settings.click();
    await Promise.all([page.waitForEvent('load'), reject.click()]);
    assert.equal(await page.evaluate(() => sessionStorage.disabled), 'true');
    assert.equal(await page.evaluate(() => document.cookie), '');
    await quiet();
    await page.reload();
    await quiet();
    assert.ok(!await accept.isVisible());
    // Revocation must survive a storage write failure, not reload into an old grant.
    await settings.click();
    await accept.click();
    await page.waitForFunction(() => window.stubLoaded);
    const peer = await context.newPage();
    await peer.goto(origin + '/');
    await peer.waitForFunction(() => window.stubLoaded);
    requests.length = 0;
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw Error('quota'); }; });
    await settings.click();
    await Promise.all([page.waitForEvent('load'), peer.waitForEvent('load', { timeout: 4000 }), reject.click()]);
    await quiet();
    assert.ok(await peer.evaluate(() => !window.dataLayer));
    // Keep a readable grant while both update and deletion fail. The independent
    // record must prevent restarts in this tab, in the peer and on fresh loads.
    if (!await accept.isVisible()) await settings.click();
    await accept.click();
    await page.waitForFunction(() => window.stubLoaded);
    await peer.waitForFunction(() => window.stubLoaded, null, { timeout: 4000 });
    requests.length = 0;
    await page.evaluate(() => {
      Storage.prototype.setItem = Storage.prototype.removeItem = () => { throw Error('read only'); };
    });
    await settings.click();
    await Promise.all([page.waitForEvent('load'), reject.click()]);
    assert.equal(await page.evaluate(id => localStorage.getItem(`review-analytics-v1:${id}`), id), 'granted');
    await quiet();
    await peer.waitForFunction(() => !window.dataLayer, null, { timeout: 4000 });
    assert.ok(await page.getByRole('alert').isVisible());
    assert.doesNotMatch(await page.evaluate(() => document.cookie), /(?:^|; )_ga/);
    await page.reload();
    await quiet();
    await peer.reload();
    assert.ok(await peer.evaluate(() => !window.dataLayer));
    await goto('/zh-cn');
    assert.match(await page.getByRole('alert').innerText(), /保存/);
    await quiet();
    // Clearing cookies must not turn the stale local grant back into permission.
    await context.clearCookies();
    await goto();
    await quiet();
    assert.ok(await accept.isVisible());
    await accept.click();
    await page.waitForFunction(() => window.stubLoaded);
    await peer.waitForFunction(() => window.stubLoaded, null, { timeout: 4000 });
    requests.length = 0;
    // Opt-out still works in a tab where even opening localStorage now fails.
    await page.evaluate(() => { sessionStorage.signal = 'blocked'; });
    await page.reload();
    await quiet();
    assert.ok(await page.getByRole('alert').isVisible());
    await settings.click();
    await reject.click();
    await peer.waitForFunction(() => !window.dataLayer, null, { timeout: 4000 });
    await page.evaluate(() => delete sessionStorage.signal);
    await page.reload();
    await quiet();
    assert.ok(await page.getByRole('alert').isVisible());
    // No persistence or messaging mechanism may be required to stop this tab.
    await peer.close();
    await settings.click();
    await accept.click();
    await page.waitForFunction(() => window.stubLoaded);
    requests.length = 0;
    await page.evaluate(() => {
      const reject = () => { throw Error('unavailable'); };
      Storage.prototype.setItem = Storage.prototype.removeItem = reject;
      BroadcastChannel.prototype.postMessage = reject;
      const descriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
      Object.defineProperty(document, 'cookie', {
        get: descriptor.get,
        set(value) { if (!value.startsWith('_ga')) reject(); descriptor.set.call(this, value); },
      });
      window.beforeDecline = true;
    });
    await settings.click();
    await reject.click();
    await quiet();
    assert.ok(await page.evaluate(id => window.beforeDecline && window[`ga-disable-${id}`], id));
    assert.doesNotMatch(await page.evaluate(() => document.cookie), /(?:^|; )_ga/);
    assert.ok(await page.getByRole('alert').isVisible());
    await page.reload();
    await quiet();
    assert.ok(await page.getByRole('alert').isVisible());
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

const aliases = [
  ['https://www.reallyenglish.cn', 'GTM-KF6WF86M'],
  ['https://www.reallyenglish.com.cn', 'GTM-WLVS5JN8'],
];
for (const [site, container] of aliases) {
  await serve({ RE_CN_GTM: '1' }, async get => {
    assert.equal(load((await get('/zh-cn')).body)(panel).attr('data-review-analytics'), 'cn-gtm', site);
    inactive(await get('/zh-cn?q=private'));
    inactive(await get('/zh-cn/contact-reallyenglish'));
    inactive(await get('/zh-cn', host, { 'Sec-GPC': '1' }));
    inactive(await get('/zh-cn', 'localhost'));
  });
}
await serve({ RE_CN_GTM: 'GTM-UNKNOWN' }, async get => inactive(await get('/zh-cn')));

async function exerciseAlias(browser, get, site, container) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const hits = [];
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (aliases.some(([alias]) => url.origin === alias) || url.origin === origin) {
      return route.fulfill(await get(url.pathname)); // replay clean SSR even for a dirty URL
    }
    hits.push([req.url(), req.headers().referer]);
    return route.fulfill({ contentType: 'text/javascript', body: 'window.stubLoaded=true' });
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    for (const url of [origin, site]) {
      await page.goto(url + '/zh-cn');
      assert.equal(await page.locator(panel).isVisible(), url === site);
    }
    await page.click('[data-reject]');
    await page.reload();
    assert.deepEqual(hits, []);
    await page.click(`${panel} button[aria-controls]`);
    await page.click('[data-accept]');
    await page.waitForFunction(() => window.stubLoaded);
    assert.deepEqual(hits, [[`https://www.googletagmanager.com/gtm.js?id=${container}`, undefined]]);
    const calls = await page.evaluate(() => window.dataLayer.map(args => Array.from(args)));
    assert.deepEqual(calls.map(call => call[0]), ['consent', 'consent', 'set', 'js']);
    assert.equal(calls[2][1].page_location, site + '/home');
    hits.length = 0;
    for (const suffix of ['?q=private', '#private']) {
      await page.goto(site + '/zh-cn' + suffix);
      assert.equal(await page.locator(panel).isVisible(), false);
    }
    await page.goto(site + '/zh-cn', { referer: 'https://example.org/?q=private' });
    assert.deepEqual(hits, []);
    await page.goto(site + '/zh-cn');
    await page.waitForFunction(() => window.stubLoaded);
    await page.click(`${panel} button[aria-controls]`);
    await page.click('[data-reject]');
    await page.waitForFunction(() => !window.stubLoaded);
    hits.length = 0;
    await page.reload();
    assert.deepEqual(hits, []);
  } finally { await context.close(); }
}

if (!process.argv.includes('--server-only')) {
  const { chromium } = await import(process.env.MIRROR_PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({ args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    for (const [site, container] of aliases) {
      await serve({ RE_CN_GTM: '1' }, get => exerciseAlias(browser, get, site, container));
    }
    for (const on of [false, true]) await serve(on ? enabled : {}, get => exercise(browser, get, on));
  } finally {
    await browser.close();
  }
  console.log('Review analytics: offline Chromium passed');
}
