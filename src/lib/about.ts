import {lstatSync,readFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {isWebReview} from './review';
import {aboutFiles,aboutRoutes,teamSizes} from './about-routes.mjs';

type Copy={title:string;intro:string[];groups:string[][]};
export type AboutPage=Copy & {key:string;lang:'en'|'zh';en:string;zh:string};
const text=(s:unknown)=>typeof s==='string' && s.trim().length>0;
function valid(key:string,lang:'en'|'zh',{title,intro,groups}:Copy){
  if(!text(title) || !Array.isArray(intro) || !intro.every(text) || intro.length!==(key==='team'?1:0)) return false;
  if(!Array.isArray(groups) || !groups.length || !groups.every(row=>Array.isArray(row) && row.every(text))) return false;
  switch(key){
    case 'values':return groups.length===1 && groups[0].length===9;
    case 'voices':return groups.every(row=>row.length===2 || row.length===3);
    case 'team':return groups.length===teamSizes[lang] && groups.every(row=>row.length===4);
    case 'delivery':return groups.length===9 && groups.every(row=>row.length>=3);
    default:return false;
  }
}
function open(dir:string){
  if(!isAbsolute(dir)) return;
  try {
    for(const file of [...aboutFiles,'about.json']){
      const stat=lstatSync(join(dir,file));
      if(!stat.isFile() || !stat.size || stat.size>2*1024*1024) return;
    }
    const source=JSON.parse(readFileSync(join(dir,'about.json'),'utf8'));
    const pages=new Map<string,AboutPage>();
    const menu=new Map<string,{en:string;zh:string;name:string}>();
    for(const [key,label,en,zh] of aboutRoutes){
      for(const lang of ['en','zh'] as const){
        const copy:Copy=source[key][lang];
        if(!valid(key,lang,copy)) return;
        const {title,intro,groups}=copy;
        pages.set(lang==='en'?en:zh,{key,en,zh,lang,title,intro,groups});
      }
      menu.set(label,{en,zh,name:key==='values'?source[key].zh.groups[0][0]:source[key].zh.title});
    }
    return {dir,pages,menu};
  } catch {return;}
}
const pack=open(process.env.RE_REVIEW_ABOUT || '');
export const reviewAbout=(request:Request)=>isWebReview(request.headers.get('host') || '') ? pack : undefined;
