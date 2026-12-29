import {readFileSync, lstatSync} from 'node:fs';
import {isAbsolute, join} from 'node:path';
import {isWebReview} from './review';
import {files} from './review-files.mjs';

type Quote = {quote:string; name:string; role:string};
// A trusted, immutable directory per server revision. Restart to rotate or disable.
function openPack(dir:string) {
  if (!isAbsolute(dir)) return;
  try {
    for (const file of [...files,'quotes.json']) {
      const stat=lstatSync(join(dir,file));
      if (!stat.isFile() || !stat.size || stat.size>8*1024*1024) return;
    }
    const quotes:Quote[]=JSON.parse(readFileSync(join(dir,'quotes.json'),'utf8'));
    if (!Array.isArray(quotes) || !quotes.length || !quotes.every(q=>
      q && [q.quote,q.name,q.role].every(s=>typeof s==='string' && s.trim()))) return;
    return {dir,quotes};
  } catch {return;}
}
export const courseFiles = ['starter-banner.png','starter-app.png'];
type Course = {title:string; overview:string; facts:string[]; features:string; items:string[]; about:string; paragraphs:string[]};
function openCourses(dir:string) {
  if (!isAbsolute(dir)) return;
  try {
    for (const file of [...courseFiles,'starter.json']) {
      const stat=lstatSync(join(dir,file));
      if (!stat.isFile() || !stat.size || stat.size>2*1024*1024) return;
    }
    const courses:Record<'en'|'zh-cn',Course>=JSON.parse(readFileSync(join(dir,'starter.json'),'utf8'));
    const text=(s:unknown)=>typeof s==='string' && s.trim().length>0;
    for (const c of [courses.en,courses['zh-cn']]) {
      if (![c.title,c.overview,c.features,c.about].every(text) ||
          ![c.facts,c.items,c.paragraphs].every(list=>Array.isArray(list) && list.length && list.every(text))) return;
    }
    return {dir,courses};
  } catch {return;}
}
const starter=openCourses(process.env.RE_REVIEW_COURSE || '');
export const reviewCourses=(request:Request)=>isWebReview(request.headers.get('host') || '') ? starter : undefined;
const pack=openPack(process.env.RE_REVIEW_MEDIA || '');
export const reviewMedia = (request:Request) => isWebReview(request.headers.get('host') || '') ? pack : undefined;
