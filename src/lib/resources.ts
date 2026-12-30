import {lstatSync,readFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {isWebReview} from './review';
import {articles,caseEn,caseZh,indexes,resourceFiles} from './resource-routes.mjs';

type Article={id:string;path:string;group:string;title:string;summary:string;detail?:string;category:string;rows:[string,string][]};
type Intro={title:string;sub:string};
const text=(v:unknown)=>typeof v==='string' && v.trim().length>0;
function open(dir:string){
  if(!isAbsolute(dir)) return;
  try {
    for(const file of [...resourceFiles,'resources.json']){
      const stat=lstatSync(join(dir,file));
      if(!stat.isFile() || !stat.size || stat.size>2*1024*1024) return;
    }
    const data=JSON.parse(readFileSync(join(dir,'resources.json'),'utf8'));
    const cases:Intro=data.cases,china:Intro=data.china;
    if(![cases.title,cases.sub,china.title,china.sub].every(text)) return;
    const stories=new Map<string,Article>();
    for(const [id,path,group,images] of articles){
      const {title,summary,category,rows,detail}=data[id];
      if(![title,summary,category].every(text) || !Array.isArray(rows) || !rows.length) return;
      let count=0;
      for(const row of rows){
        if(!Array.isArray(row) || row.length!==2 || !text(row[1])) return;
        if(row[0]==='image'){
          if(row[1]!==String(count++)) return;
        }else if(!['text','heading','item'].includes(row[0])) return;
      }
      if((detail!==undefined && typeof detail!=='string') || count!==images || count===rows.length) return;
      stories.set(path,{id,path,group,title,summary,category,rows,detail});
    }
    const menu=new Map([
      ['Case studies',{en:caseEn,zh:caseZh,name:china.title}],
      ['Blog',{en:'/blog',zh:'/blog',name:'博客（英文）'}],
    ]);
    return {dir,cases,china,stories,menu};
  } catch {return;}
}
const pack=open(process.env.RE_REVIEW_RESOURCES || '');
export const reviewResources=(request:Request)=>isWebReview(request.headers.get('host') || '') ? pack : undefined;
// The source has a self-canonical English case outside its published case index.
const supplementPath='/case-study-kio-university-0-0-4';
function openSupplement(dir:string){
  if(!isAbsolute(dir)) return;
  try {
    const file=join(dir,'case.json');
    const stat=lstatSync(file);
    if(!lstatSync(dir).isDirectory() || !stat.isFile() || !stat.size || stat.size>64*1024) return;
    const value=JSON.parse(readFileSync(file,'utf8'));
    const {title,sector,rows}=value;
    if(Object.keys(value).length!==3 || !text(title) || !text(sector) || !Array.isArray(rows) || !rows.length) return;
    for(const row of rows){
      if(!Array.isArray(row) || row.length!==2 || !['text','heading','item'].includes(row[0]) || !text(row[1])) return;
    }
    return {id:'supplement',title,category:sector,rows:rows as Article['rows']};
  } catch {return;}
}
let supplement:ReturnType<typeof openSupplement> | null;
export function resourcePage(request:Request,path:string){
  if(!isWebReview(request.headers.get('host') || '')) return;
  if(path===supplementPath){
    supplement ??= openSupplement(process.env.RE_REVIEW_CASE_SUPPLEMENT || '') ?? null;
    if(supplement) return {path,data:pack,story:supplement};
    return;
  }
  if(!pack || (!indexes.includes(path) && !pack.stories.has(path))) return;
  return {path,data:pack,story:pack.stories.get(path)};
}
