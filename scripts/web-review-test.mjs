import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import http from 'node:http';
import {load} from 'cheerio';

import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {courseRoutes} from '../src/lib/course-routes.mjs';
import {solutions,solutionFiles} from '../src/lib/solution-routes.mjs';
import {aboutRoutes,aboutFiles,teamSizes} from '../src/lib/about-routes.mjs';
import {articles,indexes,resourceFiles,caseEn,caseZh} from '../src/lib/resource-routes.mjs';
import {legacyRoutes} from '../src/lib/legacy-course-routes.mjs';
const host='web.reallyenglish.com';
const hostile='" & </script><span id="injected">bad</span><script>bad()</script>';
const origin='https://www.reallyenglish.com';
assert.equal(legacyRoutes.length,9);
assert.equal(new Set(legacyRoutes.flatMap(([, ,en,zh])=>[en,zh])).size,18);
const legacy=Object.fromEntries(legacyRoutes.map(([key])=>[key,Object.fromEntries(['en','zh-cn'].map(lang=>[lang,{
  title:`Legacy ${key} ${lang}`,facts:[lang==='en'?'Level: CEFR B2 | Exam 6':'水平级别：CEFR A1'],overview:'Overview',details:['Item'],note:'',
  features:'Features',highlights:[hostile],about:'Background',paragraphs:['Example '+hostile],
}]))]));
const brochures = new Set([
  "/academic-english-course",
  "/academic-english/readinglistening",
  "/blended-learning-solutions",
  "/business-speaking",
  "/en-gb/practical-english-ne",
  "/kickoff-for-the-toeic",
  "/need-to-read",
  "/practical-english-7-new",
  "/practical-english-starter",
  "/pronunciation-practice",
  "/toefl-itp-practice-tests",
  "/tracker-for-toeic",
  "/wordmine-2",
  "/writing-for-business",
  "/zh-cn/academic-english-course",
  "/zh-cn/academic-english/readinglistening",
  "/zh-cn/blended-learning-solutions",
  "/zh-cn/business-speaking",
  "/zh-cn/kickoff-for-the-toeic",
  "/zh-cn/need-to-read",
  "/zh-cn/practical-english-7-new",
  "/zh-cn/practical-english-ne",
  "/zh-cn/practical-english-starter",
  "/zh-cn/pronunciation-practice",
  "/zh-cn/toeful-itp-practice-tests",
  "/zh-cn/tracker-for-toeic",
  "/zh-cn/wordmine-2",
  "/zh-cn/writing-for-business"
]);
const films = new Set([
  "/blog/all",
  "/blog/key-questions-to-ask-when-choosing-digital-learning-content",
  "/blog/page/2",
  "/blog/practical-english-new-edition",
  "/blog/practical-english-new-edition-0",
  "/corporate-solutions",
  "/en-gb/esp/english-for-cabincrew",
  "/en-gb/esp/english-for-hospitality",
  "/private-language-schools",
  "/university-solutions",
  "/zh-cn",
  "/zh-cn/corporate-solutions",
  "/zh-cn/en-gb/esp/english-for-cabincrew",
  "/zh-cn/esp/english-for-hospitality",
  "/zh-cn/private-language-schools",
  "/zh-cn/university-solutions"
]);
function checkMaterial($, path, enabled) {
  const link = $('main a[data-material]');
  const kind = brochures.has(path) ? 'pdf' : films.has(path) ? 'video' : undefined;
  assert.equal(link.length, Number(enabled && !!kind), path);
  if (!link.length) return;
  assert.equal(link.attr('data-material'),kind);
  assert.equal(link.attr('target'),'_blank');
  assert.equal(link.attr('rel'),'noopener noreferrer');
  assert.equal(link.attr('referrerpolicy'),'no-referrer');
  const url = new URL(link.attr('href'));
  assert.equal(url.origin,origin);
  assert.ok(url.pathname.startsWith('/hubfs/'));
  assert.equal(url.search + url.hash,'');
  assert.match(url.pathname,kind==='pdf' ? /\.pdf$/ : /\.(mp4|mov)$/);
  assert.equal($(`[src="${url.href}"],link[href="${url.href}"]`).length,0);
  assert.match(link.text(),path.startsWith('/zh-cn') ? /视频|下载/ : /video|Download/);
}
function checkHandoff($,locale) {
  const link=$('main a[data-official-contact]');
  const zh=locale==='zh-cn';
  assert.equal(link.length,1,locale);
  assert.equal(link.attr('href'),origin+(zh?'/zh-cn':'')+'/contact-reallyenglish');
  assert.equal(link.attr('hreflang'),zh?'zh-cn':'en');
  assert.equal(link.attr('referrerpolicy'),'no-referrer');
  assert.equal(link.attr('rel'),'noreferrer');
  assert.equal(link.closest('form,[role=form]').length,0);
  if(locale==='ms-my')assert.match(link.text(),/bahasa Inggeris/);
  if(locale==='vi-vn')assert.match(link.text(),/tiếng Anh/);
}
function checkDemos($,path,active) {
  const expected = {
    '/academic-english-course': 'academic-listening academic-reading',
    '/academic-english/readinglistening': 'academic-listening academic-reading',
    '/academic-english/speaking': 'academic-speaking',
    '/academic-english/writing': 'academic-writing',
    '/blog/hospitality-english-yes-were-excited-too-sneak-peek-inside': 'hospitality',
    '/business-speaking': 'business-speaking',
    '/en-gb/esp/english-for-cabincrew': 'cabin-crew',
    '/en-gb/esp/english-for-hospitality': 'hospitality',
    '/en-gb/practical-english-ne': 'practical-reading practical-listening practical-grammar',
    '/ielts-speaking': 'ielts-speaking',
    '/ielts-writing': 'ielts-writing-one ielts-writing-two',
    '/ielts/listening_reading': 'ielts-reading ielts-listening',
    '/kickoff-for-the-toeic': 'kickoff-reading kickoff-listening',
    '/need-to-read': 'need-to-read',
    '/practical-english-7-new': 'practical-reading practical-listening practical-grammar',
    '/practical-english-starter': 'starter-speaking starter-listening',
    '/pronunciation-practice': 'pronunciation',
    '/wordmine-2': 'wordmine',
    '/writing-for-business': 'writing-business',
    '/zh-cn/academic-english-course': 'academic-listening academic-reading',
    '/zh-cn/academic-english/readinglistening': 'academic-listening academic-reading',
    '/zh-cn/academic-english/speaking': 'academic-speaking',
    '/zh-cn/academic-english/writing': 'academic-writing',
    '/zh-cn/business-speaking': 'business-speaking',
    '/zh-cn/en-gb/esp/english-for-cabincrew': 'cabin-crew',
    '/zh-cn/esp/english-for-hospitality': 'hospitality',
    '/zh-cn/ielts-a2-b2': 'ielts-reading ielts-listening',
    '/zh-cn/ielts-speaking': 'ielts-speaking',
    '/zh-cn/ielts-writing': 'ielts-writing-one ielts-writing-two',
    '/zh-cn/kickoff-for-the-toeic': 'kickoff-reading kickoff-listening',
    '/zh-cn/need-to-read': 'need-to-read',
    '/zh-cn/practical-english-7-new': 'practical-reading practical-listening practical-grammar',
    '/zh-cn/practical-english-ne': 'practical-reading practical-listening practical-grammar',
    '/zh-cn/practical-english-starter': 'starter-speaking starter-listening',
    '/zh-cn/pronunciation-practice': 'pronunciation',
    '/zh-cn/wordmine-2': 'wordmine',
  };
  const links=$('main a[href^="https://demo.learning.re/"]');
  const locale=path.startsWith('/zh-cn/')?'zh-CN':'en';
  const standalone = {'wordmine':'/wm/', 'need-to-read':'/need2read/lesson.html', 'writing-business':'/wfb/'};
  const targets=active && expected[path]?expected[path].split(' ').map(name=>
    'https://demo.learning.re'+(standalone[name]??`/demo/sample.php?course=${name}&locale=${locale}`)):[];
  assert.deepEqual(links.map((_,a)=>$(a).attr('href')).get(),targets,path);
  for(const a of links) {
    assert.equal($(a).attr('rel'),'noopener noreferrer');
    assert.equal($(a).attr('target'),'_blank');
    assert.equal($(a).attr('referrerpolicy'),'no-referrer');
  }
  assert.doesNotMatch($.html(),/lesson_\d+|lesson_id|relsConfig|errorNotifierKey/);
}

function checkResource($,path) {
  const url=origin+(path==='/blog/page/1'?'/blog':path);
  const listing=indexes.includes(path);
  assert.equal($('head script[type="application/ld+json"]').length,1,path);
  const raw=$('head script[type="application/ld+json"]').text();
  assert.doesNotMatch(raw,/<|review-media|unpublished-sentinel/);
  assert.equal($('#injected').length,0);
  const record=JSON.parse(raw);
  assert.equal(record.url,url);
  assert.equal(record.inLanguage,$('html').attr('lang'));
  assert.equal(record.name,$('main h1').text());
  assert.equal(record['@type'],listing?'CollectionPage':path.startsWith('/blog/')?'BlogPosting':'Article');
  assert.equal($('meta[property="og:type"]').attr('content'),listing?'website':'article');
  assert.equal($('meta[property="og:url"]').attr('content'),url);
  assert.ok(record.description && [...record.description].length<=180);
  for(const selector of ['meta[name=description]','meta[property="og:description"]','meta[name="twitter:description"]']) {
    assert.equal($(selector).length,1);
    assert.equal($(selector).attr('content'),record.description);
  }
  if(listing) {
    const expected=$('main .cards h2 a').toArray().map((a,i)=>({
      '@type':'ListItem',position:i+1,name:$(a).text(),url:origin+$(a).attr('href'),
    }));
    assert.deepEqual(record.mainEntity,{'@type':'ItemList',itemListElement:expected});
  } else {
    assert.equal(record.headline,record.name);
    assert.equal(record.mainEntityOfPage.url,url);
    assert.equal(record.description,$('article.story p:not(.meta)').first().text());
    for(const key of ['author','datePublished','dateModified','aggregateRating','offers']) assert.ok(!(key in record));
  }
}
function checkSearch($,path,description) {
  const url=origin+(path==='/'?'':path==='/zh-cn'?'/zh-cn/':path);
  const one=selector=>{
    const nodes=$(`head ${selector}`);
    assert.equal(nodes.length,1,`${path}: expected one ${selector}`);
    return nodes;
  };
  const locale=$('html').attr('lang');
  const title=one('title').text();
  assert.equal(one('meta[name=robots]').attr('content'),'noindex,nofollow');
  assert.equal(one('meta[name=description]').attr('content'),description);
  const territory=locale==='pt'?{}:{locale:locale==='zh-cn'?'zh_CN':'en_GB'};
  for(const [property,value] of Object.entries({title,description,type:'website',url,site_name:'ReallyEnglish',...territory})) {
    assert.equal(one(`meta[property="og:${property}"]`).attr('content'),value);
  }
  for(const [name,value] of Object.entries({card:'summary',title,description})) {
    assert.equal(one(`meta[name="twitter:${name}"]`).attr('content'),value);
  }
  assert.equal($('#injected').length,0);
  const raw=one('script[type="application/ld+json"]').text();
  assert.doesNotMatch(raw,/<|unpublished-sentinel|review-media/);
  const schema=JSON.parse(raw);
  assert.equal(schema['@context'],'https://schema.org');
  assert.equal(schema.url,url);
  assert.equal(schema.name,$('main h1').text());
  assert.equal(schema.description,description);
  const org={'@type':'Organization','@id':origin+'/#organization',name:'ReallyEnglish',url:origin+'/'};
  if($('main[data-course]').length) {
    assert.equal(one('link[rel=canonical]').attr('href'),schema.url);
    assert.equal($('main').attr('aria-labelledby'),$('main h1').attr('id'));
    assert.ok($('main h1').attr('id'));
    assert.equal(schema['@type'],'Course');
    assert.equal(schema['@id'],schema.url+'#course');
    assert.deepEqual(schema.provider,org);
    assert.equal(schema.inLanguage,undefined,'page locale does not establish instruction language');
    assert.equal(schema.mainEntityOfPage.inLanguage,locale);
    assert.equal(schema.mainEntityOfPage.url,schema.url);
    for(const field of ['offers','aggregateRating','review']) assert.ok(!(field in schema));
  } else {
    assert.equal(schema['@type'],'WebPage');
    assert.equal(schema.inLanguage,locale);
    assert.equal(schema.isPartOf['@type'],'WebSite');
    assert.equal(schema.isPartOf['@id'],origin+'/#website');
    assert.deepEqual(schema.isPartOf.publisher,org);
  }
  return schema;
}
const ptFixture={hero:[hostile,'Description'],what:['What','Lead','A','B','C'],
  benefits:Array.from({length:4},(_,i)=>['Benefit '+i,'Detail']),how:['How','D','E'],app:['App','F'],
  values:['Values','G','H'],partners:'Partners',mission:'Mission',phone:'123 | 456',email:'demo@example.invalid',address:'Address',copyright:'Copyright'};
let ptDir='',validPt=false;
async function check(mode,crm,brand,expected,pack='',catalogue='',valid=true,validSolutions=true,validAbout=true,validResources=true,validLegacy=true,validSupplement=true,enableDemo=false) {
  const server=spawn(process.execPath,['dist/server/entry.mjs'],{env:{...process.env,RE_MIRROR_PREVIEW:'',PUBLIC_CONTENT_MANIFEST:'scripts/redirect-fixture.json',
    RE_REVIEW_IELTS_DEMO:enableDemo?'named':'',
    RE_REVIEW_COURSE_DEMOS:enableDemo?'named':'',
    RE_REVIEW_CASE_SUPPLEMENT:catalogue,RE_REVIEW_PORTUGUESE:ptDir,
    RE_REVIEW_LEGACY_COURSES:pack,RE_REVIEW_RESOURCES:pack,RE_REVIEW_ABOUT:pack,RE_REVIEW_SOLUTIONS:pack,RE_REVIEW_CATALOGUE:catalogue,RE_REVIEW_MEDIA:pack,RE_REVIEW_COURSE:pack,PORT:'0',HOST:'127.0.0.1',CMS_CONTENT_MODE:mode,CRM_MODE:crm,CMS_API_URL:'',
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
      for(const path of ['/pt','/pt/']) {
        const {status,html}=await get(path);
        const $=load(html);
        if(expected && validPt) {
          assert.equal(status,200,path);
          assert.equal($('html').attr('lang'),'pt');
          checkSearch($,'/pt/',ptFixture.hero[1]);
          assert.equal($('meta[property="og:locale"],link[hreflang]').length,0);
          assert.equal($('link[rel=canonical]').attr('href'),origin+'/pt/');
          assert.equal($('meta[name=robots]').attr('content'),'noindex,nofollow');
          assert.equal($('h1').text(),hostile);
          assert.equal($('#injected,iframe,form,video,script[src^=http],img[src^=http]').length,0);
          assert.equal($('.language a[lang=pt][aria-current=page]').attr('href'),'/pt/');
          assert.equal($('.language a[lang=en]').attr('href'),'/');
          assert.equal($('.language a[lang=zh-cn]').attr('href'),'/zh-cn');
          assert.equal($('footer a[href^="mailto:"]').attr('href'),'mailto:'+ptFixture.email);
          assert.equal($('main img').length,pack?11:0);
          for(const text of Object.values(ptFixture).flat(2)) assert.ok($('body').text().includes(text));
        } else {
          assert.notEqual(status,200);
          assert.ok(!html.includes(ptFixture.email));
        }
        assert.notEqual((await get(path,'www.reallyenglish.com')).status,200);
      }
      if(expected) for(const path of ['/pt/portuguese.json','/review-media/portuguese.json','/portuguese.json','/pt/courses']) assert.equal((await get(path)).status,404,path);
      const routes = {'/':'Passionate about helping people communicate in English',
        '/zh-cn':'帮助人们自信地用英语交流', '/zh-cn/individual-org-direct':'免费试用',
        '/individual-org-direct':'START A FREE TRIAL', '/contact-reallyenglish':'Contact us',
        '/zh-cn/contact-reallyenglish':'联系我们'};
      for (const [path,title] of Object.entries(routes)) {
        const {status,html}=await get(path);
        const $=load(html);
        checkMaterial($,path,expected);
        assert.equal($('body.re-mirror').length,Number(expected),path);
        if (!expected) assert.equal(status, mode==='published'?503:path==='/'?200:404);
        if (expected) {
          // www publishes a bare EN origin but a trailing slash for the ZH home.
          const slug=path.replace(/^\/zh-cn/,'').replace(/^\/$/,'');
          const enUrl=origin+slug, zhUrl=origin+'/zh-cn'+(slug || '/');
          const canonical=path.startsWith('/zh-cn')?zhUrl:enUrl;
          assert.equal($('head link[rel=canonical]').length,1,path);
          assert.equal($('head link[rel=canonical]').attr('href'),canonical);
          assert.deepEqual($('head link[rel=alternate]').toArray().map(el=>[$(el).attr('hreflang'),$(el).attr('href')]),
            [['en',enUrl],['zh-cn',zhUrl]]);
          assert.equal($('meta[property="og:url"]').attr('content'),canonical);
          assert.equal(JSON.parse($('script[type="application/ld+json"]').text()).url,canonical);
          assert.equal(status,200);assert.equal($('h1').text(),title);
          assert.equal($('meta[name=robots]').attr('content'),'noindex,nofollow');
          assert.equal($('form,input,iframe,a[href*="mirror-preview"]').length,0);
          assert.equal($('a[href="#review-only"],#review-only').length,0);
          assert.doesNotMatch($('body').text(), /(?:p?review only|in this preview|预览版)/i);
          assert.equal($('.language a[lang=pt]').attr('href'),validPt?'/pt/':origin+'/pt/');
          const zh = path.startsWith('/zh-cn');
          assert.equal($('.brand').attr('href'),zh?'/zh-cn':'/');
          assert.equal($('.language a[lang="zh-cn"]').attr('href'),zh?path:path==='/'?'/zh-cn':'/zh-cn'+path);
          assert.equal($('.language a[lang="en"]').attr('href'),zh?path.slice(6)||'/':path);
          if(zh) {
            assert.doesNotMatch($('footer').text(),/Company Reg|VAT|London|Portland|\+44|ICP备|有限公司|All rights reserved/i);
            assert.equal($('.footer-meta a').attr('href'),origin+'/zh-cn/privacy');
            assert.equal($('.footer-meta a').text(),'隐私政策');
          } else assert.equal($('.footer-meta a').attr('href'),origin+'/uk/privacy-policy');
          assert.equal($('.footer-sites a[lang]').attr('href'),zh?'/':'/zh-cn');
          if(path==='/zh-cn') {
            assert.equal($('.testimonials').attr('aria-label'),'客户评价');
            assert.equal($('.testimonials button[data-step="1"]').attr('aria-label'),'下一条评价');
            if(pack) {
              // Never substitute another customer's translation for an unknown quote.
              assert.deepEqual($('.testimonials blockquote p').toArray().map(el=>$(el).text()),['<b>好评</b>','Original']);
              assert.deepEqual($('.testimonials blockquote strong').toArray().map(el=>$(el).text()),['Test','Other']);
              assert.equal($('.testimonials blockquote b').length,0);
              assert.deepEqual($('.testimonials blockquote span').toArray().map(el=>$(el).text()),['评审员','Teacher']);
            } else {
              assert.equal($('.testimonials [data-sample]').first().text(),'布局示例 · 课程内容');
            }
          }
          if(path==='/' || path==='/zh-cn') checkSearch($,path,$('.hero-copy p').text());
          else {
            assert.equal($('.skip-link[href="#main"]').length,1);
            checkHandoff($,zh?'zh-cn':'en');
            const main=$('main#main');
            assert.equal(main.find('textarea,select,button,[role=button],[contenteditable]').length,0);
            if(path.endsWith('/contact-reallyenglish')) {
              assert.equal(main.find('section h1').text(),title);
              assert.equal(main.find('a[lang]').attr('href'),zh?'/contact-reallyenglish':'/zh-cn/contact-reallyenglish');
              assert.equal(main.find('a[href^="mailto:"]').attr('href'),'mailto:partners@reallyenglish.com');
              assert.equal(main.find('a[href^="tel:"]').attr('href'),'tel:+442071830470');
            } else {
              assert.equal(main.find('a').length,2);
              assert.equal(main.find('a.trial-button').attr('href'),(zh?'/zh-cn':'')+'/contact-reallyenglish');
            }
          }
          if (path==='/') {
            assert.ok(html.includes('ReallyEnglish'));
            assert.equal($('video').length,Number(Boolean(pack)));
            if (pack) {
              assert.deepEqual($('blockquote p').toArray().map(el=>$(el).text()),['<b>Test</b>','Original']);
              assert.deepEqual($('blockquote span').toArray().map(el=>$(el).text()),['Reviewer','Teacher']);
              assert.equal($('blockquote b').length,0);
              assert.equal($('.partner-logos img').length,5);
              assert.equal($('.feature-tile img').length,8);
            }
            assert.equal($('.contact-link').attr('href'),'/contact-reallyenglish');
            assert.equal($('.hero .trial-button').attr('href'),'/individual-org-direct');
          }
        }
      }
      for(const [locale,trial,contact,headline,home,english,ogLocale] of [
        ['ms-my','Percubaan percuma','Hubungi kami','Lebih yakin berkomunikasi dalam bahasa Inggeris','Laman utama','bahasa Inggeris','ms_MY'],
        ['vi-vn','Dùng thử miễn phí','Liên hệ với chúng tôi','Tự tin giao tiếp bằng tiếng Anh','Trang chủ','tiếng Anh','vi_VN'],
      ]) {
        const courses=locale==='ms-my'?'Kursus bahasa Inggeris':'Các khóa học tiếng Anh';
        const index=`/${locale}/courses`;
        for(const [slug,title] of [['',headline],['/individual-org-direct',trial],['/contact-reallyenglish',contact],['/courses',courses]]) {
          const path=`/${locale}${slug}`;
          const response=await get(path);
          const $=load(response.html);
          assert.equal(response.status,expected?200:mode==='published'?503:404,path);
          assert.equal($('body.re-mirror').length,Number(expected));
          if(!expected)continue;
          assert.equal($('html').attr('lang'),locale);
          assert.equal($('h1').text(),title);
          assert.equal($('meta[name=robots]').attr('content'),'noindex,nofollow');
          assert.ok($('meta[name=description]').attr('content')?.includes('ReallyEnglish'));
          assert.equal($('meta[property="og:title"]').attr('content'),$('title').text());
          assert.equal($('link[hreflang],link[rel=alternate],link[rel=canonical],meta[property="og:url"],form,input,iframe').length,0,path);
          const schema=JSON.parse($('script[type="application/ld+json"]').text()||'null');
          assert.equal(schema?.url,undefined,path);
          assert.equal(schema?.['@type'],title===courses?'CollectionPage':title===contact?'ContactPage':'WebPage');
          assert.equal(schema.inLanguage,locale);
          assert.equal(schema.name,$('h1').text());
          assert.equal(schema.description,$('meta[name=description]').attr('content'));
          assert.equal(schema.publisher.name,'ReallyEnglish');
          assert.equal($('.menu-toggle').text().trim(),locale==='vi-vn'?'☰ Trình đơn':'☰ Menu');
          assert.equal($('meta[property="og:locale"]').attr('content'),ogLocale);
          assert.equal($('meta[property="og:description"]').attr('content'),schema.description);
          assert.equal($('.brand').attr('href'),`/${locale}`);
          assert.equal($(`nav a[href="/${locale}"]`).text(),home);
          assert.equal($(`footer a[href="/${locale}"]`).text(),home);
          assert.equal($(`nav a[href="/${locale}/individual-org-direct"]`).text(),trial);
          assert.equal($('.header-trial').attr('href'),`/${locale}/individual-org-direct`);
          assert.equal($('.contact-link').attr('href'),`/${locale}/contact-reallyenglish`);
          assert.equal($(`nav a[href="${index}"]`).length,1);
          if(title===contact || title===trial)checkHandoff($,locale);
          const fallback=slug==='/courses'?'':slug;
          assert.equal($('.language a[lang=en]').attr('href'),fallback||'/');
          assert.equal($('.language a[lang=zh-cn]').attr('href'),'/zh-cn'+fallback);
          assert.equal($('.language a[lang=pt]').attr('href'),'https://www.reallyenglish.com/pt/');
          for(const lang of ['ms-my','vi-vn']) {
            assert.equal($(`.language a[lang=${lang}]`).attr('href'),`/${lang}${slug}`);
          }
          if(slug==='/courses') {
            assert.match($('.language a[lang=en]').text(),/homepage/);
            assert.match($('.language a[lang=zh-cn]').text(),/首页/);
            assert.match($('.language a[lang=pt]').text(),/inicial/);
            assert.equal($(`main a[href="/${locale}/individual-org-direct"]`).text(),trial);
            assert.equal($(`main a[href="/${locale}/contact-reallyenglish"]`).text(),contact);
            const items=$('main article');
            const routes=new Map(courseRoutes.map(([,name,path])=>[name,valid && catalogue?path:undefined]));
            routes.set('Practical English Starter',pack?'/practical-english-starter':undefined);
            assert.equal(items.length,13);
            assert.equal(schema.mainEntity['@type'],'ItemList');
            assert.equal(schema.mainEntity.numberOfItems,items.length);
            const summaries=new Set();
            const visible=items.toArray().map((item,i)=>{
              const name=$(item).find('[lang=en]').first().text();
              assert.ok(routes.has(name),name);
              const url=routes.get(name);
              routes.delete(name);
              const description=$(item).find('p').first().text();
              assert.ok(description.length>20);
              summaries.add(description);
              const link=$(item).find('a');
              assert.equal(link.length,Number(Boolean(url)));
              if(url) {
                assert.equal(link.attr('href'),url);
                assert.equal(link.attr('hreflang'),'en');
                assert.ok(link.text().includes(english));
              }
              return {'@type':'ListItem',position:i+1,name,description,...(url?{url}:{})};
            });
            assert.equal(summaries.size,13);
            assert.deepEqual(schema.mainEntity.itemListElement,visible);
            assert.equal((await get(index,'www.reallyenglish.com')).status,404);
            continue;
          }
          for(const source of [slug||'/','/zh-cn'+slug]) {
            assert.equal(load((await get(source)).html)(`.language a[lang=${locale}]`).attr('href'),path);
          }
          if(!slug) {
            assert.equal($(`main a[href="${index}"]`).length,1);
            assert.equal($('.hero h1').text(),headline);
            assert.equal($('.hero p').text(),schema.description);
            assert.ok($('main section h2').length>=2);
            assert.match($('main').text(),/IELTS/);
            assert.equal($('.hero .trial-button').attr('href'),`/${locale}/individual-org-direct`);
            assert.equal($(`main a[href="/${locale}/contact-reallyenglish"]`).text(),contact);
            assert.ok($('main a[hreflang=en][href="/"]').text().includes(english));
            assert.equal($('[src^="http"],a[href*="mirror-preview"]').length,0);
          } else if(title===trial)assert.equal($('main .trial-button').attr('href'),`/${locale}/contact-reallyenglish`);
          else assert.equal($('main a[href^="mailto:"],main a[href^="tel:"]').length,2);
          assert.equal((await get(path,'www.reallyenglish.com')).status,404);
        }
      }
      for(const path of ['/ms-my/','/vi-vn/','/ms-my/not-translated','/vi-vn/our-values'])assert.equal((await get(path)).status,mode==='published'?503:404);
      const media='/review-media/hero-background.mp4';
      assert.equal((await get(media)).status,expected && pack ? 200 : 404);
      if (expected && pack) {
        assert.deepEqual(await get(media,host,{range:'bytes=1-3'}),{status:206,html:'ynt'});
        for (const path of ['/', '/zh-cn']) {
          const $ = load((await get(path)).html);
          const badges = $('.app-promotion a');
          assert.equal(badges.length, 2, path);
          const apple = badges.filter('[href="https://apps.apple.com/app/id1475769172"]');
          const play = badges.filter('[href="https://play.google.com/store/apps/details?id=com.reallyenglish.learn_english_now"]');
          assert.equal(apple.find('img[src="/review-media/app-store.svg"][alt="Download on the App Store"]').length, 1);
          assert.equal(play.find('img[src="/google-play-badge.png"][alt="Get it on Google Play"]').length, 1);
        }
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
        const res=await get(path+'?utm_source=test');
        const $=load(res.html);
        assert.equal($('main[data-course]').length,Number(enabled),path);
        checkMaterial($,path,enabled);
        checkDemos($,path,enabled && enableDemo);
        if(enabled) {
          assert.equal(res.status,200);
          assert.equal($('h1').text(),prefix?'示例':'Sample');
          const facts=$('main ul[aria-labelledby]').first().find('li').toArray().map(li=>$(li).text());
          assert.deepEqual(facts.slice(1),prefix?['水平级别：初级','课文数量：12']:['Level: A1','Lessons: 12']);
          assert.equal($('main #course-overview + ul strong').first().text(),prefix?'水平级别：':'Level:');
          assert.equal($('main button').length,0,'unavailable samples must not look actionable');
          assert.equal($('main #course-features').closest('.copy').next().find('img').attr('src'),'/review-media/starter-app.png');
          assert.equal($('main p').first().text(),hostile);
          const schema=checkSearch($,path,[...facts.slice(1),hostile].join(' · '));
          assert.equal(schema.educationalLevel,prefix?'初级':'A1');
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
      const showLegacy=expected && Boolean(pack) && validLegacy;
      assert.equal((await get('/review-media/legacy-courses.json')).status,404);
      if(mode==='demo') for(const path of ['/legacy-courses.json','/legacy-courses/legacy-courses.json']) {
        assert.equal((await get(path)).status,404);
      }
      const parentPages=new Map();
      for(const [key,parent,en,zh] of legacyRoutes) {
        const primary=courseRoutes.find(([id])=>id===parent);
        for(const [lang,path] of [['en',en],['zh-cn',zh]]) {
          const parentPath=primary[lang==='en'?2:3];
          if(!parentPages.has(parentPath)) parentPages.set(parentPath,load((await get(parentPath)).html));
          const parentPage=parentPages.get(parentPath);
          assert.equal(parentPage(`main a[href="${path}"]`).length,Number(showLegacy && hasCatalogue),path);
          const {status,html}=await get(path+'?mirror-preview=1');
          const $=load(html);
          assert.equal($('main[data-legacy-course]').length,Number(showLegacy),path);
          checkMaterial($,path,showLegacy);
          checkDemos($,path,showLegacy && enableDemo);
          assert.ok(!(await get(path,'www.reallyenglish.com')).html.includes('data-legacy-course'));
          if(!showLegacy) {
            assert.ok(!html.includes('Legacy '+key));
            continue;
          }
          assert.equal(status,200);
          const sample=legacy[key][lang];
          assert.equal(checkSearch($,path,sample.paragraphs[0]).educationalLevel,lang==='en'?'CEFR B2':'CEFR A1');
          assert.equal($('html').attr('lang'),lang);
          assert.equal($('main h1').text(),sample.title);
          assert.equal($('main a[href="'+parentPath+'"]').length,Number(hasCatalogue));
          assert.ok($('main li').text().includes(hostile));
          assert.equal($('main img,form,iframe,#injected').length,0);
          assert.doesNotMatch($('footer').text(),/@|\+\d/);
          assert.equal($('link[hreflang]').length,2);
          for(const [locale,target] of [['en',en],['zh-cn',zh]]) {
            assert.equal($(`link[rel=alternate][hreflang=${locale}]`).attr('href'),origin+target);
            assert.equal($(`.language a[lang=${locale}]`).attr('href'),target);
          }
        }
      }
      const directory=enabled && hasCatalogue;
      const indexesByLang={en:'/all-courses-available','zh-cn':'/zh-cn/all-courses-available'};
      for(const [lang,path] of Object.entries(indexesByLang)) {
        const zh=lang==='zh-cn';
        const {status,html}=await get(path+'?utm_source=test');
        const $=load(html);
        assert.equal($('main[data-directory]').length,Number(directory),path);
        const home=load((await get(zh?'/zh-cn':'/')).html);
        assert.equal(home(`nav details a[href="${path}"]`).length,Number(directory));
        assert.equal(load((await get(path,'www.reallyenglish.com')).html)('main[data-directory]').length,0);
        if(!directory) continue;
        assert.equal(status,200);
        assert.equal($('html').attr('lang'),lang);
        assert.equal($('nav a[aria-current=page]').attr('href'),path);
        assert.deepEqual($('meta[property="og:url"]').toArray().map(el=>$(el).attr('content')),[origin+path]);
        assert.equal($('meta[name=robots]').attr('content'),'noindex,nofollow');
        assert.equal($('link[rel=canonical]').attr('href'),origin+path);
        assert.equal($('link[hreflang]').length,2);
        for(const [locale,target] of Object.entries(indexesByLang)) {
          assert.equal($(`link[rel=alternate][hreflang=${locale}]`).attr('href'),origin+target);
          assert.equal($(`.language a[lang=${locale}]`).attr('href'),target);
        }
        assert.equal($('form,input,iframe,#injected,main b').length,0);
        assert.doesNotMatch(html,/unpublished-sentinel/);
        const schema=JSON.parse($('script[type="application/ld+json"]').text());
        assert.equal(schema['@type'],'CollectionPage');
        assert.equal(schema.name,$('main h1').text());
        assert.equal(schema.inLanguage,lang);
        assert.equal(schema.url,origin+path);
        const groups=[
          showLegacy?['starter','pronunciation','practical']:['starter','practical'],
          ['toefl','academic',...(showLegacy?['ieltsListening','ieltsWriting','ieltsSpeaking']:['ielts']),'tracker','kickoff'],
          ['hospitality','writing','reading','wordmine','business','cabin'],
        ];
        const routes=new Map([...courseRoutes,...legacyRoutes].map(([key,,en,cn])=>[key,zh?cn:en]));
        routes.set('starter',(zh?'/zh-cn':'')+'/practical-english-starter');
        assert.deepEqual($('main section h2').toArray().map(n=>$(n).text()),zh?
          ['通用英语','学术英语及考试','专业英语']:['General English','Academic & Testing','Business and Professional']);
        assert.deepEqual($('main section').toArray().map(n=>$(n).find('article a').toArray().map(a=>$(a).attr('href'))),
          groups.map(keys=>keys.map(key=>routes.get(key))));
        assert.equal($(`main section a[href="${routes.get('ielts')}"]`).length,1);
        const expectedLinks=new Map(courseRoutes.map(([key,,en,cn])=>[zh?cn:en,(zh?'示例 ':'')+key+' '+hostile]));
        expectedLinks.set((zh?'/zh-cn':'')+'/practical-english-starter',zh?'示例':'Sample');
        if(showLegacy) {
          expectedLinks.delete(routes.get('ielts'));
          for(const key of ['pronunciation','ieltsListening','ieltsWriting','ieltsSpeaking']) {
            expectedLinks.set(routes.get(key),legacy[key][lang].title);
            const card=$(`main article a[href="${routes.get(key)}"]`).closest('article');
            assert.equal(card.find('p').text(),legacy[key][lang].paragraphs[0]);
            assert.equal(card.find('img').length,0);
          }
        }
        const visible=$('main article').toArray().map((item,i)=>{
          const link=$(item).find('a');
          assert.equal(link.length,1);
          const href=link.attr('href');
          const name=$(item).find('h3').text();
          assert.equal(name,expectedLinks.get(href));
          expectedLinks.delete(href);
          const description=$(item).find('p').text();
          if(href.endsWith('/business-speaking')) assert.equal(description,'Example paragraph.');
          else assert.ok([hostile,'Example '+hostile,'Intro','Example paragraph','<b>demo</b>'].includes(description));
          return {'@type':'ListItem',position:i+1,name,description,url:origin+href};
        });
        assert.equal(expectedLinks.size,0);
        assert.deepEqual(schema.mainEntity,{'@type':'ItemList',numberOfItems:showLegacy?16:13,itemListElement:visible});
      }

      for(const [key,label,en,zh,locale] of courseRoutes) {
        assert.equal(menu(`nav a[href="${en}"]`).length, Number(hasCatalogue),label);
        for(const path of [en,zh]) {
          const {status,html}=await get(path);
          const $=load(html);
          assert.equal($('main[data-catalogue]').length,Number(hasCatalogue),path);
          checkMaterial($,path,hasCatalogue);
          checkDemos($,path,hasCatalogue && enableDemo);
          if(!hasCatalogue) continue;
          assert.equal(status,200);
          assert.equal($('html').attr('lang'),path===en?locale:'zh-cn');
          const levels={business:['Level: CEFR A1 – B2 | Exam 4','Level: CEFR A1-B2'],
            academic:['Level: CEFR A1','Level: CEFR B1'],writing:['Level: CEFR B1 and higher']};
          assert.deepEqual($('main li').toArray().map(el=>$(el).text()),['<b>demo</b>',...(levels[key]??[])]);
          const hero=$('main .course-hero');
          const preview=$('main img[src$="-app-en.webp"]');
          assert.equal(preview.length,1);
          assert.equal($('main .trial-button').attr('href'),(path===en?'':'/zh-cn')+'/contact-reallyenglish');
          if(['cabin','hospitality','practical','toefl','tracker'].includes(key)) {
            assert.equal(hero.find('h1 + ul').text(),'<b>demo</b>',path);
          } else if(key==='academic') {
            assert.equal(hero.find('img[src$="-app-en.webp"]').length,1);
            const jumps=$('main a[href^="#"]');
            assert.deepEqual(jumps.toArray().map(a=>$($(a).attr('href')).text()),['Section','Details','More']);
          } else if(key==='ielts') {
            assert.equal(hero.find('h1 + p').text(),'Intro');
            assert.equal($('main .topics li').text(),'<b>demo</b>');
          } else {
            assert.equal(hero.length,0);
          }
          if(key!=='academic') {
            const sequence=$('main h2, main img[src$="-app-en.webp"]').toArray().map(el=>$(el).text()||'preview');
            assert.deepEqual(sequence,['cabin','hospitality','practical'].includes(key)
              ? ['Section','Details','More','preview'] : ['Section','Details','preview','More'],path);
          }
          assert.equal($('main h1').text(),(path===zh?'示例 ':'')+key+' '+hostile);
          const excerpt=key==='cabin'?$('main li').text():$('main p').first().text();
          const summary=`${$('main h1').text()} — ${excerpt}`;
          const schema=checkSearch($,path,key==='business'?summary.slice(0,179).trimEnd()+'…':summary);
          assert.equal(schema.educationalLevel,key==='business'?'CEFR A1 – B2':undefined);
          assert.equal($(`link[hreflang="${locale}"]`).attr('href'),origin+en);
          assert.equal($('link[hreflang="zh-cn"]').attr('href'),origin+zh);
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
      const showSolutions=expected && !!pack && validSolutions;
      if (showSolutions && valid && validAbout && validResources && catalogue && process.env.MIRROR_PLAYWRIGHT_MODULE) {
        const {chromium}=await import(process.env.MIRROR_PLAYWRIGHT_MODULE);
        const browser=await chromium.launch();
        try {
          const page=await browser.newPage();
          const origin=`http://127.0.0.1:${port}`;
          // Use the compiled review HTML and CSS; pack fixtures contain text instead of image bytes.
          await page.route('**/*',async route=>{
            const request=route.request(),url=new URL(request.url());
            if(url.origin!==origin) return route.abort();
            if(request.resourceType()==='document') return route.fulfill({contentType:'text/html',body:(await get(url.pathname)).html});
            if(request.resourceType()==='image') return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"/>'});
            return route.continue();
          });
          for(const width of [390,1440]) {
            await page.setViewportSize({width,height:900});
            const mobile=width===390;
            // Keep the browser pass within the server watchdog. HTTP coverage below visits every story.
            const samples=['cases0','cases1','china0','china1','post0','post8'];
            for(const path of [...indexes,...articles.filter(([id])=>samples.includes(id)).map(row=>row[1])]) {
              await page.goto(origin+path);
              const label=`${path} at ${width}`;
              const blog=path.startsWith('/blog');
              const listing=indexes.includes(path);
              const layout=await page.evaluate(()=>{
                const rect=selector=>document.querySelector(selector)?.getBoundingClientRect();
                return {
                  overflow:document.documentElement.scrollWidth>innerWidth,
                  image:rect('main img')?.width,
                  edge:rect('main img')?.bottom,
                  filters:[...document.querySelectorAll('main .banner img, main .cover img')].map(img=>getComputedStyle(img).filter),
                  text:rect('main article p:not(.meta)')?.width,
                  side:rect('main aside')?.width,
                  first:rect('main article')?.width,
                  current:document.querySelector('.pages [aria-current="page"]')?.getAttribute('href'),
                  links:[...document.querySelectorAll('.cards .read')].map(a=>a.getAttribute('href')),
                };
              });
              assert.equal(layout.overflow,false,label);
              if(!blog) assert.ok(layout.filters.length && layout.filters.every(f=>f==='brightness(0.45)'),`case text backdrop ${label}`);
              if(blog) {
                assert.equal(layout.first,mobile?350:710,`post column ${label}`);
                if(!mobile) assert.equal(layout.side,340,`related posts ${label}`);
                if(listing) {
                  assert.equal(layout.current,path==='/blog/page/1'?'/blog':path,label);
                  const posts=articles.filter(row=>row[2]==='blog').map(row=>row[1]);
                  const start=path==='/blog/page/2'?10:path==='/blog/page/3'?20:0;
                  assert.deepEqual(layout.links,path==='/blog/all'?posts:posts.slice(start,start+10),label);
                }
              } else {
                assert.equal(layout.image,width,`full width banner ${label}`);
                if(listing) {
                  assert.equal(layout.edge,mobile?480:1020,`banner boundary ${label}`);
                  assert.equal(layout.first,mobile?350:527,`case card ${label}`);
                } else {
                  assert.equal(layout.text,mobile?350:804,`case body ${label}`);
                  assert.ok((mobile?[450,600]:[500,580]).includes(layout.edge),`case banner ${label}`);
                }
              }
            }
            for(const [key,,en,zh] of solutions) for(const path of [en,zh]) {
              await page.goto(origin+path);
              const layout=await page.evaluate(()=>{
                const rect=selector=>document.querySelector(selector)?.getBoundingClientRect();
                return {bottom:rect('.solution-hero').bottom,title:rect('h1').width,overflow:document.documentElement.scrollWidth>innerWidth,
                  diagram:rect('main > .split img')?.x,support:rect('div > .split img')?.width,benefit:rect('.benefits h2')?.width,
                  cover:rect('article img')?.width,headingBottom:rect('article h3')?.bottom,coverTop:rect('article img')?.top};
              });
              const label=`${path} at ${width}`;
              assert.equal(layout.overflow,false,label);
              assert.equal(layout.bottom,key==='blend'?(mobile?275:460):(mobile?700:600),`hero boundary ${label}`);
              assert.equal(layout.title,mobile?320:1050,`headline width ${label}`);
              if(key==='blend') {
                assert.equal(layout.diagram,mobile?35:825,`intro diagram alignment ${label}`);
                assert.equal(layout.support,mobile?320:420,`support image ${label}`);
              } else {
                assert.equal(layout.benefit,mobile?350:1080,`stacked benefits ${label}`);
                assert.equal(layout.cover,193,`course cover ${label}`);
                assert.ok(layout.headingBottom<=layout.coverTop,`title before cover ${label}`);
              }
            }
          }
          console.log('PASS: desktop and mobile resource layouts, blog pagination and Solutions geometry in both languages');
        } finally {await browser.close();}
      }
      const descriptions=new Set();
      function checkPage($,path,en,zh,description) {
        assert.equal($('html').attr('lang'),path===en?'en':'zh-cn');
        assert.equal($('title').text(),$('main h1').text()+' | Reallyenglish');
        assert.equal($('link[rel=canonical]').length,1);
        assert.equal($('link[rel=canonical]').attr('href'),origin+path);
        assert.deepEqual($('link[rel=alternate]').toArray().map(el=>[$(el).attr('hreflang'),$(el).attr('href')]),
          [['en',origin+en],['zh-cn',origin+zh]]);
        const schema=checkSearch($,path,description);
        assert.equal(schema['@id'],origin+path+'#webpage');
        assert.ok(!descriptions.has(description),path);
        descriptions.add(description);
      }
      for(const [,label,en,zh,keys] of solutions){
        assert.equal(menu(`nav a[href="${en}"]`).length,Number(showSolutions),label);
        for(const path of [en,zh]){
          const {status,html}=await get(path+'?utm_source=test');
          const $=load(html);
          assert.equal($('main[data-solution]').length,Number(showSolutions),path);
          checkMaterial($,path,showSolutions);
          if(!showSolutions) continue;
          assert.equal(status,200);
          assert.equal($('h1').text(),'<b>Solution</b>');
          assert.equal($('form,iframe,main b,nav .sector-destinations a[href="#review-only"]').length,0);
          const intro=$('main p').first().text();
          assert.ok(intro.includes(hostile));
          const summary=$('h1').text()+' — '+intro.split(' Next sentence')[0];
          checkPage($,path,en,zh,intro.includes('🌍')?Array.from(summary).slice(0,179).join('')+'…':summary);
          assert.equal($('.language a[lang="zh-cn"]').attr('href'),zh);
          assert.equal($('.language a[lang="en"]').attr('href'),en);
          assert.equal($('main .cards a').length,keys.filter(k=>k==='starter'||hasCatalogue).length);
          assert.equal($('main .contact').attr('href'),(path===en?'':'/zh-cn')+'/contact-reallyenglish');
        }
      }
      for(const file of ['solutions.json','solution-blend.webp']) {
        const path='/review-media/'+file;
        assert.equal((await get(path)).status,showSolutions && file.endsWith('.webp')?200:404);
        assert.equal((await get(path,'www.reallyenglish.com')).status,404);
      }
      assert.equal((await get('/corporate-solutions','www.reallyenglish.com')).html.includes('data-solution'),false);
      const showAbout=expected && !!pack && validAbout;
      for(const [key,label,en,zh] of aboutRoutes){
        assert.equal(menu(`nav a[href="${en}"]`).length,Number(showAbout),label);
        for(const path of [en,zh]){
          const {status,html}=await get(path+'?utm_source=test');
          const $=load(html);
          assert.equal($('main[data-about]').length,Number(showAbout),path);
          if(!showAbout) continue;
          assert.equal(status,200);
          assert.equal($('h1').text(),'<b>Example</b>');
          assert.equal($('form,iframe,main b').length,0);
          const details={
            team:$('.banner p').text(),
            values:$('.overview p').text(),
            delivery:$('.feature h2').toArray().map(el=>$(el).text()).join(' · '),
            voices:$('.banner blockquote').first().text()+' · '+$('.banner figcaption').first().text(),
          };
          const heading=key==='values'?$('.overview h2').text():$('h1').text();
          assert.ok(details[key].includes(hostile));
          checkPage($,path,en,zh,heading+' — '+details[key]);
          assert.equal($('.language a[lang="zh-cn"]').attr('href'),zh);
          assert.equal($('.language a[lang="en"]').attr('href'),en);
          assert.equal($('main .contact').attr('href'),(path===en?'':'/zh-cn')+'/contact-reallyenglish');
          if(key==='team') assert.equal($('main article').length,path===en?13:14);
          if(key==='voices') {
            assert.equal($('main figcaption').first().text(),`Attribution voices ${path===en?'en':'zh'} ${hostile}`);
            assert.deepEqual($('.banner blockquote').map((_,el)=>$(el).text()).get(),['<b>Example</b>','Second','Third']);
            assert.equal($('.banner a').length,3);
            $('.banner a').each((i,el)=>assert.equal($(el).attr('href'),'#'+$('.banner figure').eq(i).attr('id')));
            assert.equal($('.voices blockquote').text(),'Fourth');
            assert.equal($('.voices figcaption span').text(),'Role');
          }
          if(key==='values') {
            assert.deepEqual($('main section').map((_,el)=>$(el).find('p').length).get(),[1,2,2,3]);
            assert.equal($('.lilac p').first().text(),'Text 6');
          }
          if(key==='delivery') {
            assert.equal($('.feature').length,8);
            assert.equal($('.feature img').length,8);
            assert.equal($('.end h2').text(),'Topic');
          }
        }
        assert.equal((await get(en,'www.reallyenglish.com')).html.includes('data-about'),false);
      }
      assert.equal((await get('/review-media/about.json')).status,404);
      assert.equal((await get('/review-media/about-team-zh-13.webp')).status,showAbout?200:404);
      assert.equal((await get('/review-media/about-team-zh-13.webp','www.reallyenglish.com')).status,404);
      const hasResources=expected && !!pack && validResources;
      const extraPath='/case-study-kio-university-0-0-4';
      const extra=await get(extraPath);
      const extraPage=load(extra.html);
      const showExtra=expected && !!catalogue && validSupplement;
      assert.equal(extraPage('main[data-resource="cases"]').length,Number(showExtra),extraPath);
      if(showExtra){
        assert.equal(extra.status,200);
        checkResource(extraPage,extraPath);
        assert.equal(extraPage('main h1').text(),'<b>Supplement</b>');
        assert.equal(extraPage('main aside p').text(),'Sector: Example');
        assert.equal(extraPage('main article p').first().text(),'<b>Body</b>');
        assert.equal(extraPage('main img,main b,form,iframe,link[hreflang]').length,0);
        assert.equal(extraPage('link[rel=canonical]').attr('href'),origin+extraPath);
        assert.equal(extraPage('meta[name=robots]').attr('content'),'noindex,nofollow');
        assert.equal(extraPage('.language a[lang="zh-cn"]').attr('href'),'/zh-cn');
        assert.equal(extraPage('main .back').attr('href'),hasResources?caseEn:undefined);
        assert.equal(extraPage('main aside a').attr('href'),hasResources?caseEn:undefined);
      }
      assert.ok(!(await get(extraPath,'www.reallyenglish.com')).html.includes('Supplement'));
      for(const path of ['/review-media/case.json','/case-supplement/case.json','/provenance.json']){
        const response=await get(path);
        assert.equal(response.status,mode==='published' && !path.startsWith('/review-media/')?503:404,path);
        assert.ok(!response.html.includes('Supplement'));
      }
      for(const path of [caseEn,'/blog']) assert.equal(menu(`nav a[href="${path}"]`).length,Number(hasResources));
      for(const path of [...indexes,...articles.map(row=>row[1])]){
        const {status,html}=await get(path);
        const $=load(html);
        assert.equal($('main[data-resource]').length,Number(hasResources),path);
        checkMaterial($,path,hasResources);
        checkDemos($,path,hasResources && enableDemo);
        if(!hasResources) continue;
        checkResource($,path);
        assert.equal(status,200);
        assert.equal($('form,iframe,main b').length,0);
        assert.equal($('meta[name=robots]').attr('content'),'noindex,nofollow');
        assert.equal($('link[rel=canonical]').attr('href'),'https://www.reallyenglish.com'+(path==='/blog/page/1'?'/blog':path));
        if(!indexes.includes(path)) {
          assert.equal($('main h1').text(),'<b>Headline</b>');
          assert.equal($('main article p:not(.meta)').first().text(),'<b>Example</b>');
          if(path.startsWith('/blog/')) {
            assert.equal($('main aside a img').length,4);
            assert.equal($('main article .back').attr('href'),'/blog');
          } else {
            assert.equal($('main h1').siblings('img').length,1);
            if(path===articles.find(([id])=>id==='cases1')[1]) {
              assert.equal($('main h1').siblings('p').text(),'Subtitle');
              assert.equal($('main aside p').first().text(),'Sector: Example');
            }
          }
        }
        if(path===caseEn || path===caseZh){
          assert.equal($(`main a[href="${extraPath}"]`).length,0);
          assert.equal($('.language a[lang="zh-cn"]').attr('href'),caseZh);
          assert.equal($('.language a[lang="en"]').attr('href'),caseEn);
        }else {
          assert.equal($('link[hreflang]').length,0);
          assert.equal($('.language a[lang="zh-cn"]').attr('href'),'/zh-cn');
          assert.equal($('.language a[lang="en"]').attr('href'),'/');
        }
      }
      for(const file of ['resources.json','resource-post0.webp']){
        const path='/review-media/'+file;
        assert.equal((await get(path)).status,hasResources && file.endsWith('.webp')?200:404);
        assert.equal((await get(path,'www.reallyenglish.com')).status,404);
      }
      assert.equal((await get('/blog','www.reallyenglish.com')).html.includes('data-resource'),false);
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
  await writeFile(join(dir,'quotes.json'),JSON.stringify([{quote:'<b>Test</b>',name:'Test',role:'Reviewer','zh-cn':{quote:'<b>好评</b>',role:'评审员'}}, {quote:'Original',name:'Other',role:'Teacher'}]));
  for(const file of ['starter-banner.png','starter-app.png']) await writeFile(join(dir,file),'synthetic');
  const sample=title=>({title,overview:'Overview',facts:['<b>lesson</b>',...(title==='示例'?['水平级别：初级','课文数量：12']:['Level: A1','Lessons: 12'])],features:'Features',items:['Item'],about:'About',paragraphs:[hostile],draft:'unpublished-sentinel'});
  await writeFile(join(dir,'starter.json'),JSON.stringify({en:sample('Sample'),'zh-cn':sample('示例')}));
  const sampleSection={title:'Section',body:['Sample']};
  const intro={title:'Case studies',sub:'Examples'};
  const resources={cases:intro,china:intro};
  for(const [id,,,n] of articles){
    resources[id]={title:'<b>Headline</b>',summary:'Example',category:'Example',rows:[['text','<b>Example</b>'],...Array.from({length:n},(_,i)=>['image',String(i)])]};
  }
  resources.cases1.rows.unshift(['heading','Subtitle'],['text','Sector: Example']);
  for(const name of resourceFiles) await writeFile(join(dir,name),'fixture');
  await writeFile(join(dir,'resources.json'),JSON.stringify(resources));
  const about={};
  for(const [key] of aboutRoutes){
    about[key]={};
    for(const lang of ['en','zh']){
      const detail=`${key} ${lang} ${hostile}`;
      const groups={values:[Array.from({length:9},(_,i)=>i===1?detail:`Text ${i}`)],
        delivery:Array.from({length:9},(_,i)=>[i===0?detail:'Topic','Summary','Paragraph']),
        team:Array(teamSizes[lang]).fill(['Group','Name','Role','Bio']),
        voices:[['<b>Example</b>','Attribution '+detail],['Second','Two'],['Third','Three'],['Fourth','Four','Role']]};
      about[key][lang]={title:'<b>Example</b>',intro:key==='team'?[detail]:[],groups:groups[key],draft:'unpublished-sentinel'};
    }
  }
  for(const name of aboutFiles) await writeFile(join(dir,name),'fixture');
  await writeFile(join(dir,'about.json'),JSON.stringify(about));
  const pages={};
  for(const [key,,,,keys] of solutions){
    const item={title:'<b>Solution</b>',draft:'unpublished-sentinel',introBody:'Intro text',cta:'CTA',sections:Array(keys.length?3:4).fill(sampleSection),heading:'Courses',cards:keys.map(()=>sampleSection),quote:Array(5).fill('<b>Quote</b>')};
    const intro=`${key} ${hostile}.`;
    pages[key]={
      // With the title, the first sentence ends at character 178. No trailing ellipsis.
      en:{...item,intro:key==='blend'?`EN ${key} ${hostile}`.padEnd(159,'a')+'. Next sentence.':`EN ${intro}`},
      zh:{...item,intro:`示例 ${intro}`+(key==='blend'?'🌍'.repeat(120):'')},
    };
  }
  for(const name of solutionFiles) await writeFile(join(dir,name),'fixture');
  await writeFile(join(dir,'solutions.json'),JSON.stringify(pages));
  const book={};
  for(const [key] of courseRoutes) {
    const list=['li','<b>demo</b>'];
    const section=['h2','Section'];
    const blocks=key==='ielts' ? [['p','Intro'],list,section] :
      ['cabin','hospitality','practical','toefl','tracker'].includes(key) ? [list,section] : [section,list];
    if(key==='business') blocks.push(['p','Example paragraph. '+'Additional sentence '.repeat(15)]);
    else if(key!=='cabin') blocks.push(['p','Example paragraph']);
    if(key==='business') blocks.push(['li','Level: CEFR A1 – B2 | Exam 4'],['li','Level: CEFR A1-B2']);
    if(key==='academic') blocks.push(['li','Level: CEFR A1'],['li','Level: CEFR B1']);
    if(key==='writing') blocks.push(['li','Level: CEFR B1 and higher']);
    blocks.push(['h3','Details'],['h3','More']);
    const page={title:key+' '+hostile,draft:'unpublished-sentinel',blocks,banner:`course-${key}-banner-en.webp`,image:`course-${key}-app-en.webp`};
    book[key]={en:page,zh:{...page,title:'示例 '+page.title}};
    for(const name of [page.banner,page.image]) await writeFile(join(dir,name),'fixture');
  }
  await writeFile(join(dir,'catalogue.json'),JSON.stringify(book));
  const legacyFile=join(dir,'legacy-courses.json');
  await writeFile(legacyFile,JSON.stringify(legacy));
  const extra={title:'<b>Supplement</b>',sector:'Sector: Example',rows:[['text','<b>Body</b>']]};
  await writeFile(join(dir,'case.json'),JSON.stringify(extra));
  ptDir=dir;
  const ptFile=join(dir,'portuguese.json');
  await writeFile(ptFile,JSON.stringify(ptFixture));
  validPt=true;
  await check('demo','demo','reallyenglish',true,dir,dir,true,true,true,true,true,true,true);
  await check('demo','demo','reallyenglish',true,'',dir);
  await check('published','demo','reallyenglish',false,dir,dir);
  await check('demo','twenty','reallyenglish',false,dir,dir);
  await check('demo','demo','partner-demo',false,dir,dir);
  validPt=false;
  await writeFile(ptFile,JSON.stringify({...ptFixture,how:['How','D','https://example.invalid']}));
  await rm(join(dir,'solution-figure-1-zh.webp'));
  await check('demo','demo','reallyenglish',true,dir,dir,true,false);
  await writeFile(join(dir,'solution-figure-1-zh.webp'),'fixture');
  const attribution=about.voices.zh.groups[0].pop();
  await writeFile(join(dir,'about.json'),JSON.stringify(about));
  await check('demo','demo','reallyenglish',true,dir,dir,true,true,false);
  about.voices.zh.groups[0].push(attribution);
  await writeFile(join(dir,'about.json'),JSON.stringify(about));
  resources.post0.rows.push(['image','../unlisted']);
  await writeFile(join(dir,'resources.json'),JSON.stringify(resources));
  await check('demo','demo','reallyenglish',true,dir,dir,true,true,true,false);
  resources.post0.rows.pop();
  await writeFile(join(dir,'resources.json'),JSON.stringify(resources));
  const bad=structuredClone(legacy);
  bad.pronunciation['zh-cn'].paragraphs=['https://example.invalid/'];
  await writeFile(legacyFile,JSON.stringify(bad));
  await check('demo','demo','reallyenglish',true,dir,dir,true,true,true,true,false);
  await writeFile(legacyFile,JSON.stringify(legacy));
  book.cabin.zh.image='../outside';
  await writeFile(join(dir,'catalogue.json'),JSON.stringify(book));
  await check('demo','demo','reallyenglish',true,dir,dir,false);
  extra.rows.push(['image','0']);
  await writeFile(join(dir,'case.json'),JSON.stringify(extra));
  await check('demo','demo','reallyenglish',true,dir,dir,false,true,true,true,true,false);
  await rm(join(dir,'case.json'));
  await check('demo','demo','reallyenglish',true,dir,dir,false,true,true,true,true,false);
} finally {await rm(dir,{recursive:true,force:true});}
console.log('PASS: isolated media, escaped quotes, exact routes, brand and mode checks');