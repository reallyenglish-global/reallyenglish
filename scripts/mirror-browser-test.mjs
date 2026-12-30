import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
const {chromium}=await import(process.env.MIRROR_PLAYWRIGHT_MODULE||'playwright');
const child=spawn(process.execPath,['dist/server/entry.mjs'],{env:{...process.env,HOST:'127.0.0.1',PORT:'0',RE_MIRROR_PREVIEW:'1',CRM_MODE:'demo',CMS_API_URL:''},stdio:['ignore','pipe','pipe']});
let logs='';child.stdout.on('data',c=>logs+=c);child.stderr.on('data',c=>logs+=c);
let browser;
try{
 let port;for(let i=0;i<100;i++){port=Number(logs.match(/127\.0\.0\.1:(\d+)/)?.[1]);if(port)break;if(child.exitCode!==null)throw Error(logs);await delay(100);}assert.ok(port,logs);
 browser=await chromium.launch({headless:true,args:['--no-sandbox']});const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
 const external=[];page.on('request',req=>{if(!req.url().startsWith(`http://localhost:${port}/`))external.push(req.url());});
 await page.goto(`http://localhost:${port}/?mirror-preview=1`,{waitUntil:'load'});
 const frame=await page.locator('.hero').evaluate(e=>({x:e.getBoundingClientRect().left,width:e.getBoundingClientRect().width,viewport:document.documentElement.clientWidth}));
 assert.equal(frame.x,0,'homepage hero reaches the left viewport edge (no demo layout leakage)');assert.equal(frame.width,frame.viewport,'homepage hero spans the viewport');
 const carousel=page.getByRole('region',{name:'Customer testimonials'});assert.equal(await carousel.count(),1,'accessible customer testimonial carousel');
 const visibleQuote=()=>carousel.locator('article:not([hidden])');
 const slides=await carousel.locator('article').allTextContents();
 assert.ok(slides.length>=3);
 const checkSlide=async index=>{
   assert.equal(await visibleQuote().count(),1);
   assert.equal(await visibleQuote().textContent(),slides.at(index));
 };
 await checkSlide(0);
 await carousel.getByRole('button',{name:'Next testimonial'}).click();await checkSlide(1);
 await carousel.getByRole('button',{name:'Previous testimonial'}).click();await checkSlide(0);
 await carousel.getByRole('button',{name:'Previous testimonial'}).click();await checkSlide(-1);
 await carousel.getByRole('button',{name:'Next testimonial'}).focus();await page.keyboard.press('Enter');await checkSlide(0);
 console.log('PASS: carousel next, previous, wraparound and keyboard activation');
 for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await page.evaluate(async()=>{for(const image of document.images)image.loading='eager';await Promise.all(Array.from(document.images).map(image=>image.decode().catch(()=>{})));});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`overflow at ${width}`);assert.deepEqual(await page.locator('img').evaluateAll(images=>images.filter(image=>!image.complete||image.naturalWidth===0).map(image=>image.src)),[]);}
 for(const width of [1440,390]) {
   await page.setViewportSize({width,height:900});
   for(const lang of ['zh-cn','en']) {
     await page.locator('.language summary').click();
     await page.locator(`.language a[lang="${lang}"]`).click();
     assert.equal(await page.locator('html').getAttribute('lang'),lang);
     assert.equal(new URL(page.url()).search,'?mirror-preview=1');
     // Compare geometry rather than pixels: this fixture deliberately has no private media.
     const layout=await page.evaluate(()=>{
       const box=selector=>document.querySelector(selector).getBoundingClientRect();
       const header=box('.site-header'),hero=box('.hero'),title=box('.hero h1'),cta=box('.hero .trial-button');
       const nav=innerWidth<=760?'.menu-toggle':'.nav-group summary';
       return {header:header.height, bottom:hero.bottom, titleWidth:title.width, titleTop:title.top,
         fullWidth:['.hero','.testimonials','.track-record','.content-panel'].every(selector=>{
           const section=box(selector);
           return section.left===0 && section.right===document.documentElement.clientWidth;
         }),
         contained:title.top>=header.bottom && cta.bottom<=hero.bottom && cta.top>title.bottom,
         target:box(nav).height, language:box('.language summary').height,
         columns:getComputedStyle(document.querySelector('.feature-row')).gridTemplateColumns.split(' ').length};
     });
     const phone=width===390, chinese=lang==='zh-cn';
     assert.ok(layout.fullWidth,`full-width homepage sections: ${lang} at ${width}px`);
     assert.equal(layout.header,phone?70:76,'navigation bar height');
     assert.ok(layout.target>=40 && layout.language>=40,'navigation hit areas');
     assert.equal(layout.bottom,chinese?900:phone?650:720,'hero boundary including header');
     assert.ok(layout.contained,'title and CTA fit inside hero');
     assert.equal(layout.titleWidth,chinese?(phone?350:1080):(phone?320:1050));
     const titleTop=chinese?(phone?308:284):(phone?143:203);
     assert.ok(Math.abs(layout.titleTop-titleTop)<18,`heading position ${lang} ${width}: ${layout.titleTop}`);
     assert.equal(layout.columns,phone?1:4,'feature grid');
     assert.equal(await page.locator('a[href="#review-only"]').count(),0);
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   }
 }
 await page.getByRole('button',{name:'Menu' ,exact:true}).click();assert.equal(await page.getByRole('button',{name:'Menu',exact:true}).getAttribute('aria-expanded'),'true');await page.getByText('SOLUTIONS',{exact:true}).click();assert.ok(await page.getByText('Blended learning solution',{exact:true}).isVisible());await page.keyboard.press('Escape');assert.equal(await page.getByRole('button',{name:'Menu',exact:true}).getAttribute('aria-expanded'),'false');
 assert.deepEqual(external,[]);assert.equal(await page.locator('form,input').count(),0);
 await page.locator('.menu-toggle').click();
 await page.locator('.contact-link').click();
 for(const [width,title] of [[390,'Contact us'],[1440,'联系我们']]){
   await page.setViewportSize({width,height:900});
   assert.equal(await page.locator('h1').innerText(),title);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   if(process.env.CONTACT_CAPTURE)await page.screenshot({path:`${process.env.CONTACT_CAPTURE}/contact-${width}.png`});
   assert.equal(await page.locator('main a[href="mailto:partners@reallyenglish.com"]').count(),1);
   assert.equal(await page.locator('main form,main input').count(),0);
   if(width===390)await page.locator('main a[lang="zh-cn"]').click();
 }
 assert.deepEqual(external,[]);
 console.log('PASS: mobile Contact navigation, locale switch, direct contact details');
 for(const width of [320,390,1440]) {
   await page.setViewportSize({width,height:900});
   for(const prefix of ['', '/zh-cn']) {
     const origin=`http://localhost:${port}${prefix}`;
     await page.goto(origin+'/individual-org-direct?mirror-preview=1');
     const checkHero=async()=>{
       const hero=await page.locator('main').evaluate(el=>({
         width:el.getBoundingClientRect().width, background:getComputedStyle(el).backgroundImage,
         overflow:document.documentElement.scrollWidth-innerWidth,
         bottom:el.getBoundingClientRect().bottom,
       }));
       assert.equal(hero.width,width);
       assert.equal(hero.overflow,0);
       assert.match(hero.background,/gradient/);
       assert.ok(hero.bottom>=900);
       assert.equal(await page.locator('form,input,textarea,iframe,main button').count(),0);
     };
     await checkHero();
     const cta=page.locator('main .trial-button');
     const contrast=await cta.evaluate(link=>{
       const luminance=rgb=>rgb.match(/\d+/g).map(Number)
         .map(c=>c<=10?c/3294.6:((c/255+.055)/1.055)**2.4)
         .reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0);
       const style=getComputedStyle(link);
       const ink=luminance(style.color),surface=luminance(style.backgroundColor);
       return (Math.max(ink,surface)+.05)/(Math.min(ink,surface)+.05);
     });
     assert.ok(contrast>=4.5,`trial CTA contrast: ${contrast}`);
     await cta.click();
     assert.equal(page.url(),origin+'/contact-reallyenglish?mirror-preview=1');
     await checkHero();
     const card=await page.locator('main section').boundingBox();
     assert.equal(card.width,Math.min(width-40,864));
     assert.equal(card.x,(width-card.width)/2);
   }
 }
 assert.deepEqual(external,[]);
 console.log('PASS: full-width trial and contact heroes, localized contact CTA and responsive card');
 console.log('PASS: desktop/mobile no overflow, all images load, mobile navigation and Escape, zero external requests or forms');
}finally{await browser?.close();child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),delay(3000)]);if(child.exitCode===null)child.kill('SIGKILL');}