import {lstatSync, readFileSync} from 'node:fs';
import {isAbsolute, join} from 'node:path';
import {isWebReview} from './review';

type PortugueseHome = {
  hero:string[]; what:string[]; benefits:string[][]; how:string[]; app:string[]; values:string[];
  partners:string; mission:string; phone:string; email:string; address:string; copyright:string;
};
const text=(value:unknown)=>typeof value==='string' && value.trim().length>0 && value.length<=1500
  && !/[\u0000-\u001f\u007f]|\/\/|(?:javascript|data|mailto):/i.test(value);
const lines=(value:unknown,count:number)=>Array.isArray(value) && value.length===count && value.every(text);

// Separate, immutable review pack. Missing or incomplete copy leaves the www link intact.
function openPortuguese(dir:string):PortugueseHome | undefined {
  if (!isAbsolute(dir)) return;
  try {
    if (!lstatSync(dir).isDirectory()) return;
    const file=join(dir,'portuguese.json');
    const stat=lstatSync(file);
    if (!stat.isFile() || !stat.size || stat.size>64*1024) return;
    const p:PortugueseHome=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(file)));
    if (!p || Object.keys(p).length!==12 || !lines(p.hero,2) || !lines(p.what,5) || !lines(p.how,3)
      || !lines(p.app,2) || !lines(p.values,3) || !Array.isArray(p.benefits) || p.benefits.length!==4
      || !p.benefits.every(pair=>lines(pair,2))
      || ![p.partners,p.mission,p.phone,p.email,p.address,p.copyright].every(text)
      || !/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(p.email) || !/^[+\d ()|-]+$/.test(p.phone)) return;
    return p;
  } catch { return; }
}
const pack=openPortuguese(process.env.RE_REVIEW_PORTUGUESE || '');
export const reviewPortuguese=(request:Request)=>isWebReview(request.headers.get('host') || '') ? pack : undefined;
