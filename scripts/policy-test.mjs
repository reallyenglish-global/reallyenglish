// Run after npm run build, from the archive root. No network beyond loopback.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {load} from 'cheerio';

const host='web.reallyenglish.com';
const dir=mkdtempSync(join(tmpdir(),'policy-test-'));
const paths=['/demo-terms-of-use-','/zh-cn/demo-terms-of-use-','/terms-of-use','/zh-cn/terms-of-use','/uk/eula','/zh-cn/eula','/cookie-policy','/uk/privacy-policy','/uk/platform-privacy-policy','/zh-cn/privacy'];
const pack=Object.fromEntries(paths.map(path=>[path,{title:`Fixture "${path}" & <script>`,body:[['h2',{},['Example']],['p',{},['A <script> ',['a',{href:'/uk/eula?x=1&y=2',target:'_blank',rel:'noopener noreferrer'},['link']],' 2040']],['ol',{start:'7'},[['li',{},['seven']]]],['table',{},[['tbody',{},[['tr',{},[['td',{rowspan:'2'},['cell']]]]]]]]]}]));
async function check(data,expected,env={}) {
  if(data) writeFileSync(join(dir,'policies.json'),JSON.stringify(data));
  const child=spawn(process.execPath,['dist/server/entry.mjs'],{env:{HOST:'127.0.0.1',PORT:'0',BRAND_HOST_MAP:JSON.stringify({[host]:'reallyenglish','localhost':'reallyenglish'}),CMS_CONTENT_MODE:'demo',CRM_MODE:'demo',RE_REVIEW_POLICIES:dir,...env},stdio:['ignore','pipe','inherit']});
  try {
    for await (const chunk of child.stdout) {
      const port=chunk.toString().match(/127.0.0.1:(\d+)/)?.[1]; if(!port) continue;
      async function visit(path,domain=host){return new Promise((resolve,reject)=>http.get({hostname:'127.0.0.1',port,path,headers:{host:domain}},async res=>{let body='';res.setEncoding('utf8');for await(const s of res)body+=s; resolve([res.statusCode,load(body)]);}).on('error',reject));}
      for(const path of paths){
        const [status,$]=await visit(path);assert.equal(status,expected,path);
        if(status===503)assert.equal($('body').text(),'Content unavailable');
        if(status!==200)continue;
        assert.equal($('html[itemscope]').attr('itemtype'),'https://schema.org/WebPage');
        assert.equal($('head meta[itemprop=name]').attr('content'),$('title').text());
        assert.equal($('head meta[itemprop=inLanguage]').attr('content'),path.startsWith('/zh-cn/')?'zh-cn':'en');
        assert.equal($('head link[itemprop=url]').attr('href'),'https://www.reallyenglish.com'+path);
        assert.equal($('link[rel=canonical]').attr('href'),$('head link[itemprop=url]').attr('href'));
        assert.equal($('meta[property="og:title"]').attr('content'),$('title').text());
        assert.equal($('meta[property="og:url"]').attr('content'),$('link[rel=canonical]').attr('href'));
        assert.equal($('main [itemprop]').length,0);
        const region=path.startsWith('/uk/')?'UK':path.startsWith('/zh-cn/')?'zh-CN':'EN';
        assert.equal($('head meta[name=description]').length,1,path);
        assert.equal($('head meta[name=description]').attr('content'),`${data[path].title} | ReallyEnglish (${region})`,path);
        assert.equal($('title').text(),data[path].title);
        assert.equal($('main p').text(),'A <script> link 2040');assert.equal($('main a').attr('href'),'/uk/eula?x=1&y=2');
        assert.equal($('main a').attr('target'),'_blank');assert.equal($('main a').attr('rel'),'noopener noreferrer');
        assert.equal($('ol').attr('start'),'7');assert.equal($('td').attr('rowspan'),'2');assert.equal($('script,form,iframe').length,0);
        assert.equal($('[name=robots]').attr('content'),'noindex,nofollow');assert.equal($('link[hreflang]').length,path.includes('terms-of-use')?2:0);
        assert.equal((await visit(path,'localhost'))[0],404);
      }
      for(const p of ['/policies.json','/policies/policies.json','/review-media/policies.json'])assert.equal((await visit(p))[0],expected===503 && !p.startsWith('/review-media/') ? 503 : 404);
      return;
    }
    assert.fail('no server');
  } finally {child.kill()}
}
try {
  await check(null,404);await check(pack,200);await check(pack,404,{RE_REVIEW_POLICIES:''});
  // Policy pages must remain script-free even with preview analytics configured.
  await check(pack,200,{RE_REVIEW_GA4:'1',RE_REVIEW_GA4_TEST_ID:'G-'+'0'.repeat(10)});
  await check(pack,404,{CRM_MODE:'disabled'});
  await check(pack,404,{BRAND_HOST_MAP:JSON.stringify({[host]:'other'})});
  await check(pack,503,{CMS_CONTENT_MODE:'published',CMS_API_URL:''});
  for(const bad of [['script',{},['x']],['a',{href:'javascript:x'},['x']],['p',{onclick:'x'},[]],['ol',{start:'x'},[]]]){
    const copy=structuredClone(pack);copy[paths.at(-1)].body.push(bad);await check(copy,404);
  }
  const emptyHeading=structuredClone(pack);
  emptyHeading[paths[0]].body[0][2]=[];
  await check(emptyHeading,404);
  delete pack[paths.at(-1)]; await check(pack,404);console.log('policy synthetic tests passed');
} finally {rmSync(dir,{recursive:true,force:true})}
