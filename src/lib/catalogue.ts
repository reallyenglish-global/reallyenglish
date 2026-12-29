import {lstatSync,readFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {isWebReview} from './review';
import {courseRoutes} from './course-routes.mjs';

type Part={kind:'heading'|'list'|'paragraph';lines:string[]};
export type Entry={title:string;banner:string;image:string;parts:Part[];en:string;zh:string;locale:string;chinese:boolean};
function openCatalogue(dir:string) {
  if(!isAbsolute(dir)) return;
  try {
    const checked=(file:string)=>{
      const path=join(dir,file);
      const stat=lstatSync(path);
      if(!stat.isFile() || !stat.size || stat.size>2*1024*1024) throw Error('invalid course file');
      return path;
    };
    const content=JSON.parse(readFileSync(checked('catalogue.json'),'utf8'));
    const images=new Set<string>();
    const pages=new Map<string,Entry>();
    const menu=new Map<string,{en:string;zh:string;name:string}>();
    const text=(s:unknown)=>typeof s==='string' && s.trim().length>0;
    for(const [key,label,en,zh,locale] of courseRoutes) {
      for(const lang of ['en','zh']) {
        const {title,banner,image,blocks}=content[key][lang];
        if(!text(title) || !Array.isArray(blocks) || !blocks.length) return;
        for(const [kind,file] of [['banner',banner],['app',image]]) {
          if(!['en','zh'].some(l=>file===`course-${key}-${kind}-${l}.webp`)) return;
          checked(file);
          images.add(file);
        }
        const parts:Part[]=[];
        for(const row of blocks) {
          if(!Array.isArray(row) || row.length!==2 || !text(row[1])) return;
          const [tag,line]=row;
          if(!['h2','h3','p','li'].includes(tag)) return;
          const last=parts.at(-1);
          if(tag==='li' && last?.kind==='list') last.lines.push(line);
          else parts.push({kind:tag==='li'?'list':tag==='p'?'paragraph':'heading',lines:[line]});
        }
        pages.set(lang==='en'?en:zh,{title,banner,image,parts,en,zh,locale,chinese:lang==='zh'});
      }
      menu.set(label,{en,zh,name:content[key].zh.title});
    }
    return {dir,images,pages,menu};
  } catch {return;}
}
// A complete pair set or none. No content-supplied routes, URLs or markup.
const catalogue=openCatalogue(process.env.RE_REVIEW_CATALOGUE || '');
export const reviewCatalogue=(request:Request)=>isWebReview(request.headers.get('host') || '') ? catalogue : undefined;
