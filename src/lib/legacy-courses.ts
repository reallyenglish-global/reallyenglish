import {lstatSync,readFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {legacyRoutes} from './legacy-course-routes.mjs';
import {isWebReview} from './review';

type Copy = {
  title:string; facts:string[]; overview:string; details:string[]; note:string;
  features:string; highlights:string[]; about:string; paragraphs:string[];
};
export type LegacyCourse = Copy & {en:string; zh:string; parent:string; lang:'en'|'zh-cn'};

function exact(value:unknown,keys:string[]):value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value)
    && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
}
function text(value:unknown) {
  return typeof value==='string' && value.length<=2000 && value.trim().length>0
    && !/(?:https?:|www\.|mailto:|tel:|@|\/\/|[\u0000-\u001f])/i.test(value);
}
function lines(value:unknown,min=1) {
  return Array.isArray(value) && value.length>=min && value.length<=30 && value.every(text);
}
function valid(value:unknown):value is Copy {
  return exact(value,['title','facts','overview','details','note','features','highlights','about','paragraphs'])
    && text(value.title) && lines(value.facts,0) && text(value.overview) && lines(value.details)
    && (value.note==='' || text(value.note)) && text(value.features) && lines(value.highlights)
    && text(value.about) && lines(value.paragraphs);
}

// Read a complete bilingual set once. Neither routes nor assets come from the pack.
function openPack(dir:string) {
  if(!isAbsolute(dir)) return;
  try {
    const file=join(dir,'legacy-courses.json');
    const stat=lstatSync(file);
    if(!lstatSync(dir).isDirectory() || !stat.isFile() || stat.size>512*1024) return;
    const data:unknown=JSON.parse(readFileSync(file,'utf8'));
    if(!exact(data,legacyRoutes.map(([key])=>key))) return;
    const pages=new Map<string,LegacyCourse>();
    for(const [key,parent,en,zh] of legacyRoutes) {
      const pair=data[key];
      if(!exact(pair,['en','zh-cn'])) return;
      for(const lang of ['en','zh-cn'] as const) {
        const copy=pair[lang];
        if(!valid(copy)) return;
        pages.set(lang==='en'?en:zh,{...copy,parent,en,zh,lang});
      }
    }
    return pages;
  } catch {return;}
}
const pages=openPack(process.env.RE_REVIEW_LEGACY_COURSES || '');
export const reviewLegacyCourses=(request:Request)=>isWebReview(request.headers.get('host') || '') ? pages : undefined;
