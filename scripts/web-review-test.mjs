import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import http from 'node:http';
import {load} from 'cheerio';

const host='web.reallyenglish.com';
async function check(mode,crm,brand,expected) {
  const server=spawn(process.execPath,['dist/server/entry.mjs'],{env:{...process.env,RE_MIRROR_PREVIEW:'',PUBLIC_CONTENT_MANIFEST:'',
    PORT:'0',HOST:'127.0.0.1',CMS_CONTENT_MODE:mode,CRM_MODE:crm,CMS_API_URL:'',
    BRAND_HOST_MAP:JSON.stringify({[host]:brand,'www.reallyenglish.com':'reallyenglish'})},stdio:['ignore','pipe','inherit']});
  const exit=once(server,'exit');
  const timeout=setTimeout(()=>server.kill('SIGKILL'),20000);
  try {
    let logs='';
    for await(const chunk of server.stdout){
      logs+=chunk;
      const port=logs.match(/127\.0\.0\.1:(\d+)/)?.[1];
      if (!port) continue;
      const get=(path,domain=host)=>new Promise((resolve,reject)=>{
        http.get({hostname:'127.0.0.1',port,path,headers:{host:domain}},res=>{
          let html='';res.on('data',b=>html+=b);res.on('end',()=>resolve({html,status:res.statusCode}));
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
          assert.equal($('form,input,video,iframe,a[href*="mirror-preview"]').length,0);
          if (path==='/') {
            assert.ok(html.includes('ReallyEnglish'));
            assert.equal($('.contact-link').attr('href'),'/contact-reallyenglish');
            assert.equal($('.hero .trial-button').attr('href'),'/individual-org-direct');
          }
        }
      }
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
await check('published','demo','reallyenglish',false);
await check('demo','twenty','reallyenglish',false);
await check('demo','demo','partner-demo',false);
console.log('PASS: isolated web review, no forms, exact routes, brand and mode checks');
