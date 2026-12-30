import assert from 'node:assert/strict';
import {articles,indexes} from '../../src/lib/resource-routes.mjs';
import {aboutRoutes} from '../../src/lib/about-routes.mjs';
import {solutions} from '../../src/lib/solution-routes.mjs';
import {courseRoutes} from '../../src/lib/course-routes.mjs';
import {load} from 'cheerio';

export async function verifyShell(manifest, draftPath, port=4322) {
  const origin = `http://localhost:${port}`;
  const get = path => {
    const url = new URL(path, origin);
    assert.equal(url.origin, origin);
    return fetch(url, {redirect:'manual', signal:AbortSignal.timeout(15000)});
  };
  const course = manifest.pages.find(p => /practical-english/.test(p.path));
  assert.ok(course, 'Missing course in disposable manifest');
  // Some legacy exports omit the directory. Exercise the published/recovered
  // CMS shell for each imported locale, never the demo pack in its place.
  const directories=['/all-courses-available','/zh-cn/all-courses-available'].filter(path=>manifest.pages.some(p=>p.path===path));
  for (const path of ['/', ...directories, ...indexes, ...articles.map(row=>row[1]), ...[...courseRoutes,...solutions,...aboutRoutes].flatMap(([, ,en,zh])=>[en,zh]), course.path, '/practical-english-starter', '/zh-cn/practical-english-starter', '/contact-reallyenglish', '/zh-cn/contact-reallyenglish']) {
    const page = manifest.pages.find(p => p.path === path);
    assert.ok(page);
    const response = await get(path);
    assert.equal(response.status, 200);
    const $ = load(await response.text());
    assert.equal($('body.cms-review > header.site-header').length, 1);
    assert.equal($('body.cms-review > footer.site-footer').length, 1);
    assert.equal($('html').attr('lang'), page.locale);
    assert.equal($('#source-content').attr('data-content-hash'), page.contentHash);
    assert.equal($('form, a[href*="mirror-preview"]').length, 0);
  }
  assert.equal((await get(draftPath)).status, 404);
  console.log('PASS: Strapi-backed shell on home, course and bilingual Contact; draft absent');
}
