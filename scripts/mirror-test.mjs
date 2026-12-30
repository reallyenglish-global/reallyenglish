import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {load} from 'cheerio';

const child = spawn(process.execPath, ['dist/server/entry.mjs'], {env:{...process.env,HOST:'127.0.0.1',PORT:'0',RE_MIRROR_PREVIEW:'1',CRM_MODE:'demo',CMS_API_URL:''},stdio:['ignore','pipe','pipe']});
let logs=''; child.stdout.on('data',c=>logs+=c); child.stderr.on('data',c=>logs+=c);
let port;
const request=(path='/?mirror-preview=1',host='localhost')=>new Promise((resolve,reject)=>{http.get({hostname:'127.0.0.1',port,path,headers:{host:`${host}:${port}`}},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode,body}));}).on('error',reject);});
try {
  for(let i=0;i<100;i++){port=Number(logs.match(/127\.0\.0\.1:(\d+)/)?.[1]);if(port)break;if(child.exitCode!==null)throw Error(logs);await delay(100);}
  assert.ok(port,`server readiness: ${logs}`);
  const response=await request();assert.equal(response.status,200);const $=load(response.body);
  assert.equal($('video[autoplay]').length,0,'hero is static by default, without unstoppable motion');
  assert.equal($('.contact-link').attr('href'),'/contact-reallyenglish?mirror-preview=1');
  for(const [path,lang,title] of [['/contact-reallyenglish','en','Contact us'],['/zh-cn/contact-reallyenglish','zh-cn','联系我们']]){
    const url=path+'?mirror-preview=1';
    const res=await request(url);assert.equal(res.status,200);
    const doc=load(res.body);
    assert.equal(doc('html').attr('lang'),lang);
    assert.equal(doc('h1').text(),title);
    assert.equal(doc('link[rel=canonical]').attr('href'),'https://www.reallyenglish.com'+path);
    assert.equal(doc('link[hreflang]').length,2);
    assert.equal(doc('form,input,textarea').length,0);
    for(const other of [await request(path),await request(url,'127.0.0.1')])assert.doesNotMatch(other.body,/mailto:partners@reallyenglish/);
  }
  for(const title of ['Proven track record','What we do','How we do it']) assert.ok($('h2').toArray().some(e=>$(e).text()===title),`missing section: ${title}`);
  assert.match($('main').text(),/More than 1.8 million students/);
  assert.equal($('.feature-tile').length,8,'eight observed feature tiles');
  assert.equal($('.partnerships span').length,5,'five text-only partners');
  assert.equal($('.app-promotion img, .partnerships img, video').length,0,'no restricted media');
  assert.equal($('.testimonials [data-sample]').length,3,'only labelled layout samples');
  console.log('PASS: complete observed below-hero sections, eight tiles, app and five partners');
  if(process.env.MIRROR_TEST_STAGE!=='content'){
    assert.equal($('form').length,0);assert.equal($('input').length,0);
    assert.equal($('footer form, footer input, footer button').length,0,'no dummy subscription controls');
    assert.match($('footer').text(),/Company Reg. No. 16120581/);assert.match($('footer').text(),/VAT number: 369219369/);
    assert.match($('.nav-group').eq(1).text(),/Blended learning solution/);assert.equal($('.nav-group').eq(1).find('li li').length,3,'sector solutions has three nested destinations');assert.match($('.nav-group').eq(2).text(),/Our values/);
    assert.equal($('head link[rel=canonical]').attr('href'),'https://www.reallyenglish.com');
    assert.equal($('head link[rel=alternate][hreflang="zh-cn"]').attr('href'),'https://www.reallyenglish.com/zh-cn/');
    for(const e of $('img,video,source,script[src],link[href]:not([rel=canonical],[rel=alternate][hreflang])').toArray()){const value=$(e).attr('src')||$(e).attr('href');if(value)assert.ok(value.startsWith('/'),`nonlocal resource: ${value}`);}
    for(const e of $('a.trial-button').toArray())assert.equal($(e).attr('href'),'/individual-org-direct?mirror-preview=1');
    const noQuery=await request('/');assert.doesNotMatch(noQuery.body,/Passionate about helping/);
    for(const host of ['127.0.0.1','partner.localhost','example.com'])assert.doesNotMatch((await request('/?mirror-preview=1',host)).body,/Passionate about helping/);
    const placeholder=await request('/individual-org-direct?mirror-preview=1');assert.equal(placeholder.status,200);assert.equal(load(placeholder.body)('form').length,0);
    console.log('PASS: shell, newsletter disabled, no forms or remote resources, local CTAs, query and exact-host gates');
  }
}finally{child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),delay(3000)]);if(child.exitCode===null)child.kill('SIGKILL');}

// A fresh process verifies the opt-in is server-side, not just query/host filtering.
if(process.env.MIRROR_TEST_STAGE!=='content'){
 const disabled=spawn(process.execPath,['dist/server/entry.mjs'],{env:{...process.env,HOST:'127.0.0.1',PORT:'0',RE_MIRROR_PREVIEW:'0',CRM_MODE:'demo',CMS_API_URL:''},stdio:['ignore','pipe','pipe']});
 let disabledLogs='';disabled.stdout.on('data',c=>disabledLogs+=c);disabled.stderr.on('data',c=>disabledLogs+=c);
 try{port=undefined;for(let i=0;i<100;i++){port=Number(disabledLogs.match(/127\.0\.0\.1:(\d+)/)?.[1]);if(port)break;if(disabled.exitCode!==null)throw Error(disabledLogs);await delay(100);}assert.ok(port,disabledLogs);const off=await request();assert.doesNotMatch(off.body,/Passionate about helping/);assert.match(off.body,/Help your learners use English with confidence/);assert.equal((await request('/individual-org-direct?mirror-preview=1')).status,404);console.log('PASS: environment opt-in absent denies mirror and CTA placeholder, default demo preserved');}
 finally{disabled.kill('SIGTERM');await Promise.race([new Promise(r=>disabled.once('exit',r)),delay(3000)]);if(disabled.exitCode===null)disabled.kill('SIGKILL');}
}