import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {load} from 'cheerio';
import {once} from 'node:events';

const hash = value => createHash('sha256').update(value).digest('hex');
const cms = createServer((req,res) => {
  const path = new URL(req.url, 'http://localhost').searchParams.get('path');
  if (path === '/draft') return res.writeHead(404).end();
  if (path === '/offline') return res.writeHead(503).end();
  const contentHtml = '<h1>Published body</h1>';
  const canonical = 'https://www.reallyenglish.com' + path;
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({path, canonical, sourceUrl:canonical, title:'Editor title', description:'Test page',
    externalKey:hash(`reallyenglish\0${path}`), contentHtml, contentHash:hash(contentHtml),
    locale:path.startsWith('/zh-cn/')?'zh-cn':'en', alternates:[{locale:'en',path:'/course'}],
    navigation:[{text:'Published link',href:'https://www.reallyenglish.com/course'}],
    footer:{html:'<p>Published footer</p>'}}));
});
cms.listen(0,'127.0.0.1');
await once(cms,'listening');
async function verify(flag,crm,enabled) {
  const app = spawn(process.execPath,['dist/server/entry.mjs'],{env:{...process.env,
    PORT:'0', HOST:'127.0.0.1', RE_CMS_SHELL:flag, CMS_CONTENT_MODE:'published', CRM_MODE:crm,
    RE_MIRROR_PREVIEW:'0', CMS_READ_TOKEN:'local-fixture',CMS_API_URL:`http://127.0.0.1:${cms.address().port}`,
    BRAND_HOST_MAP:JSON.stringify({localhost:'reallyenglish','127.0.0.1':'reallyenglish'})},
    stdio:['ignore','pipe','inherit']});
  const exit = once(app,'exit');
  const timer = setTimeout(()=>app.kill('SIGKILL'),30000);
  try {
    let output='';
    for await (const chunk of app.stdout) {
      output+=chunk;
      const port=output.match(/127\.0\.0\.1:(\d+)/)?.[1];
      if (!port) continue;
      const get=(path,host='localhost')=>fetch(`http://${host}:${port}${path}`,{signal:AbortSignal.timeout(5000)});
      for(const path of ['/','/course','/all-courses-available','/zh-cn/all-courses-available','/zh-cn/contact-reallyenglish','/individual-org-direct']) {
        const response=await get(path);
        assert.equal(response.status,200,path);
        const $=load(await response.text());
        assert.equal($('body.re-mirror').length,Number(enabled),path);
        assert.equal($('#source-content h1').text(),'Published body');
        assert.equal($('html').attr('lang'),path.startsWith('/zh-cn/')?'zh-cn':'en');
        assert.equal($('link[rel=canonical]').attr('href'),'https://www.reallyenglish.com'+path);
        assert.equal($('header a[href="/course"]:not([hreflang])').text(),'Published link');
        assert.match($('footer').text(),/Published footer/);
        assert.equal($('form').length, enabled?0:1);
        if (enabled) {
          assert.equal($('a[href*="mirror-preview"]').length,0);
          assert.equal($('header a[hreflang=en]').attr('href'),'/course');
          assert.equal($('meta[name=robots]').attr('content'),'noindex,nofollow');
        }
      }
      if (enabled && process.env.MIRROR_PLAYWRIGHT_MODULE) {
        const {chromium}=await import(process.env.MIRROR_PLAYWRIGHT_MODULE);
        const browser=await chromium.launch();
        try {
          const page=await browser.newPage();
          for (const width of [390,1440]) {
            await page.setViewportSize({width,height:900});
            await page.goto(`http://localhost:${port}/zh-cn/contact-reallyenglish`);
            if(width===390) await page.locator('.menu-toggle').click();
            await page.getByText('Published link',{exact:true}).click({timeout:3000});
            await page.waitForURL(`http://localhost:${port}/course`,{timeout:3000});
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
          }
          console.log('PASS: published menu navigation on phone and desktop');
        } finally {await browser.close();}
      }
      assert.equal((await get('/draft')).status,404);
      assert.equal((await get('/offline')).status,503);
      assert.equal(load(await (await get('/course','127.0.0.1')).text())('body.re-mirror').length,0);
      return;
    }
    assert.fail('Server not ready');
  } finally { app.kill(); await exit; clearTimeout(timer); }
}
try {
  await verify('1','demo',true);
  await verify('0','demo',false);
  await verify('1','twenty',false);
  console.log('PASS: published shell, locale, manifest data, draft/outage and default boundaries');
} finally { cms.close(); }
