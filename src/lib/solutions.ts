import {lstatSync,readFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {isWebReview} from './review';
import {solutionFiles,solutions} from './solution-routes.mjs';

type Section={title:string;body:string[]};
type Copy={title:string;intro:string;cta:string;sections:Section[];introBody:string;heading:string;cards:Section[];quote:string[]};
export type Solution={key:string;en:string;zh:string;lang:'en'|'zh';copy:Copy;courses:string[]};
function open(dir:string){
  if(!isAbsolute(dir)) return;
  try {
    for(const file of [...solutionFiles,'solutions.json']){
      const stat=lstatSync(join(dir,file));
      if(!stat.isFile() || !stat.size || stat.size>2*1024*1024) return;
    }
    const source=JSON.parse(readFileSync(join(dir,'solutions.json'),'utf8'));
    const text=(s:unknown)=>typeof s==='string' && s.trim().length>0;
    const group=(s:Section)=>text(s.title) && Array.isArray(s.body) && s.body.length && s.body.every(text);
    const pages=new Map<string,Solution>();
    const menu=new Map<string,{en:string;zh:string;name:string}>();
    for(const [key,label,en,zh,courses] of solutions){
      for(const lang of ['en','zh'] as const){
        const copy:Copy=source[key][lang];
        if(![copy.title,copy.intro,copy.cta].every(text) || !Array.isArray(copy.sections) ||
          copy.sections.length!==(courses.length?3:4) || !copy.sections.every(group)) return;
        if(courses.length && (![copy.introBody,copy.heading].every(text) || !Array.isArray(copy.cards) ||
          copy.cards.length!==courses.length || !copy.cards.every(group) || !Array.isArray(copy.quote) ||
          copy.quote.length!==5 || !copy.quote.every(text))) return;
        pages.set(lang==='en'?en:zh,{key,en,zh,lang,copy,courses});
      }
      menu.set(label,{en,zh,name:source[key].zh.title});
    }
    return {dir,pages,menu};
  } catch {return;}
}
const pack=open(process.env.RE_REVIEW_SOLUTIONS || '');
export const reviewSolutions=(request:Request)=>isWebReview(request.headers.get('host') || '') ? pack : undefined;
