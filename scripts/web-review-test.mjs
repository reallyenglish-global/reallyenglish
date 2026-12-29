import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import http from 'node:http';
import {load} from 'cheerio';

import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {courseRoutes} from '../src/lib/course-routes.mjs';
const host='web.reallyenglish.com';
async function check(mode,crm,brand,expected,pack='',catalogue='',valid=true) {
  const server=spawn(process.execPath,['dist/server/entry.mjs'],{env:{...process.env,RE_MIRROR_PREVIEW:'',PUBLIC_CONTENT_MANIFEST:'scripts/redirect-fixture.json',
    RE_REVIEW_CATALOGUE:catalogue,RE_REVIEW_MEDIA:pack,RE_REVIEW_COURSE:pack,PORT:'0',HOST:'127.0.0.1',CMS_CONTENT_MODE:mode,CRM_MODE:crm,CMS_API_URL:'',
    BRAND_HOST_MAP:JSON.stringify({[host]:brand,'www.reallyenglish.com':'reallyenglish'})},stdio:['ignore','pipe','inherit']});
  const exit=once(server,'exit');
  const timeout=setTimeout(()=>server.kill('SIGKILL'),20000);
  try {
    let logs='';
    for await(const chunk of server.stdout){
      logs+=chunk;
      const port=logs.match(/127\.0\.0\.1:(\d+)/)?.[1];
      if (!port) continue;
      const get=(path,domain=host,headers={},withHeaders=false)=>new Promise((resolve,reject)=>{
        http.get({hostname:'127.0.0.1',port,path,headers:{host:domain,...headers}},res=>{
          let html='';res.on('data',b=>html+=b);res.on('end',()=>resolve({html,status:res.statusCode,...(withHeaders ? {headers:res.headers} : {})}));
        }).on('error',reject);
      });
      const routes = {'/':'Passionate about helping people communicate in English',
        '/individual-org-direct':'START A FREE TRIAL', '/contact-reallyenglish':'Contact us',
        '/zh-cn/contact-reallyenglish':'联系我们'};
      for (const [path,title] of Object.entries(routes)) {
        const {status,html}=await get(path);
        const $=load(html);
        assert.equal($('body.re-mirror').length,Number(expected),path);
        if (!expected) assert.equal(status, mode==='published'?503:path==='/'?200:404);
        if (expected) {
          assert.equal($('link[rel=canonical]').length,0);
          assert.equal(status,200);assert.equal($('h1').text(),title);
          assert.equal($('meta[name=robots]').attr('content'),'noindex,nofollow');
          assert.equal($('form,input,iframe,a[href*="mirror-preview"]').length,0);
          if (path==='/') {
            assert.ok(html.includes('ReallyEnglish'));
            assert.equal($('video').length,Number(Boolean(pack)));
            if (pack) {
              assert.equal($('blockquote p').text(),'<b>Test</b>');
              assert.equal($('blockquote b').length,0);
              assert.equal($('.partner-logos img').length,5);
              assert.equal($('.feature-tile img').length,8);
            }
            assert.equal($('.contact-link').attr('href'),'/contact-reallyenglish');
            assert.equal($('.hero .trial-button').attr('href'),'/individual-org-direct');
          }
        }
      }
      const media='/review-media/hero-background.mp4';
      assert.equal((await get(media)).status,expected && pack ? 200 : 404);
      if (expected && pack) {
        assert.deepEqual(await get(media,host,{range:'bytes=1-3'}),{status:206,html:'ynt'});
        assert.equal((await get(media,host,{range:'bytes=100-'})).status,416);
      }
      assert.equal((await get(media,'www.reallyenglish.com')).status,404);
      assert.equal((await get('/review-media/quotes.json')).status,404);
      if (expected) {
        const robots=await get('/robots.txt');
        assert.equal(robots.status,200);
        assert.match(robots.html,/Disallow: \//);
        assert.equal((await get('/sitemap.xml')).status,404);
        const moved=await get('/old?utm_source=mail&utm_campaign=Spring%20Sale&extra=drop',host,{},true);
        assert.equal(moved.status,301);
        assert.equal(moved.headers.location,'/new?utm_source=mail&utm_campaign=Spring+Sale');
        assert.equal(moved.headers['cache-control'],'no-store');
      }
      const enabled=expected && Boolean(pack);
      for(const prefix of ['', '/zh-cn']) {
        const path=prefix+'/practical-english-starter';
        const res=await get(path);
        const $=load(res.html);
        assert.equal($('main[data-course]').length,Number(enabled),path);
        if(enabled) {
          assert.equal(res.status,200);
          assert.equal($('h1').text(),prefix?'示例':'Sample');
          assert.equal($('link[rel=canonical]').attr('href'),'https://www.reallyenglish.com'+path);
          assert.equal($('link[hreflang]').length,2);
          assert.equal($('main li b, form, iframe').length,0);
          assert.equal($('main li').first().text(),'<b>lesson</b>');
          assert.equal($('.contact-link').attr('href'),prefix+'/contact-reallyenglish');
          assert.equal($('meta[name=robots]').attr('content'),'noindex,nofollow');
          assert.equal(load((await get('/')).html)('nav a[href="/practical-english-starter"]').length,1);
        }
      }
      assert.equal((await get('/review-media/starter-banner.png')).status,enabled?200:404);
      assert.equal((await get('/review-media/starter.json')).status,404);
      assert.equal((await get('/practical-english-starter','www.reallyenglish.com')).html.includes('data-course'),false);
      const hasCatalogue=expected && valid && Boolean(catalogue);
      const menu=load((await get('/')).html);
      for(const [key,label,en,zh,locale] of courseRoutes) {
        assert.equal(menu(`nav a[href="${en}"]`).length, Number(hasCatalogue),label);
        for(const path of [en,zh]) {
          const {status,html}=await get(path);
          const $=load(html);
          assert.equal($('main[data-catalogue]').length,Number(hasCatalogue),path);
          if(!hasCatalogue) continue;
          assert.equal(status,200);
          assert.equal($('html').attr('lang'),path===en?locale:'zh-cn');
          assert.equal($('main li').text(),'<b>demo</b>');
          assert.equal($('form,iframe,main b').length,0);
          assert.equal($('link[rel=canonical]').attr('href'),'https://www.reallyenglish.com'+path);
          assert.equal($('.language a[lang="zh-cn"]').attr('href'),zh);
          assert.equal($('.language a[lang="en"]').attr('href'),en);
          assert.equal($('.contact-link').attr('href'),(path===en?'':'/zh-cn')+'/contact-reallyenglish');
        }
      }
      assert.equal((await get('/review-media/course-cabin-app-en.webp')).status,hasCatalogue?200:404);
      assert.equal((await get('/review-media/catalogue.json')).status,404);
      assert.equal((await get('/business-speaking','www.reallyenglish.com')).html.includes('data-catalogue'),false);
      const production=await get('/?mirror-preview=1','www.reallyenglish.com');
      assert.equal(production.status,mode==='published'?503:200);
      assert.equal(load(production.html)('body.re-mirror').length,0);
      assert.equal((await get('/admin')).status,404);
      return;
    }
    assert.fail('Missing server port');
  } finally {server.kill();await exit;clearTimeout(timeout);}
}
await check('demo','demo','reallyenglish',true);
const dir=await mkdtemp(join(tmpdir(),'review-pack-'));
try {
  const {files}=await import('../src/lib/review-files.mjs');
  for (const file of files) await writeFile(join(dir,file),'synthetic');
  await writeFile(join(dir,'quotes.json'),JSON.stringify([{quote:'<b>Test</b>',name:'Test',role:'Reviewer'}]));
  for(const file of ['starter-banner.png','starter-app.png']) await writeFile(join(dir,file),'synthetic');
  const sample=title=>({title,overview:'Overview',facts:['<b>lesson</b>'],features:'Features',items:['Item'],about:'About',paragraphs:['Example']});
  await writeFile(join(dir,'starter.json'),JSON.stringify({en:sample('Sample'),'zh-cn':sample('示例')}));
  const book={};
  for(const [key] of courseRoutes) {
    const page={title:key,blocks:[['h2','Section'],['li','<b>demo</b>']],banner:`course-${key}-banner-en.webp`,image:`course-${key}-app-en.webp`};
    book[key]={en:page,zh:page};
    for(const name of [page.banner,page.image]) await writeFile(join(dir,name),'fixture');
  }
  await writeFile(join(dir,'catalogue.json'),JSON.stringify(book));
  await check('demo','demo','reallyenglish',true,dir,dir);
  await check('published','demo','reallyenglish',false,dir,dir);
  await check('demo','twenty','reallyenglish',false,dir,dir);
  await check('demo','demo','partner-demo',false,dir,dir);
  book.cabin.zh.image='../outside';
  await writeFile(join(dir,'catalogue.json'),JSON.stringify(book));
  await check('demo','demo','reallyenglish',true,dir,dir,false);
} finally {await rm(dir,{recursive:true,force:true});}
console.log('PASS: isolated media, escaped quotes, exact routes, brand and mode checks');