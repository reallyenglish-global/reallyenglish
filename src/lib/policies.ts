import {lstatSync,readFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {isWebReview} from './review';

// Only these two sets declare matching reciprocal source alternates.
const pairs = [
  ['/demo-terms-of-use-', '/zh-cn/demo-terms-of-use-'],
  ['/terms-of-use', '/zh-cn/terms-of-use'],
];
const routes = [...pairs.flat(), '/cookie-policy', '/uk/eula', '/zh-cn/eula',
  '/uk/privacy-policy', '/uk/platform-privacy-policy', '/zh-cn/privacy'];
const lang = (path:string) => path.startsWith('/zh-cn/') ? 'zh-cn' : 'en';
const tags = ['h2','h3','h5','div','p','br','span','strong','em','u','a',
  'ol','ul','li','table','thead','tbody','tr','th','td'];
export type PolicyNode = string | [string,Record<string,string>,PolicyNode[]];
type Copy = {title:string; body:PolicyNode[]};

function allowed(tag:string,key:string,value:string) {
  if(typeof value!=='string') return false;
  if(tag==='ol' && key==='type') return value==='1';
  if((tag==='ol' && key==='start') || (tag==='td' && key==='rowspan')) return /^[1-9]\d{0,3}$/.test(value);
  if(tag==='a' && key==='target') return ['_blank','blank'].includes(value);
  if(tag==='a' && key==='rel') return value.trim().split(/\s+/).every(token=>['noopener','noreferrer','nofollow'].includes(token));
  if(tag!=='a' || key!=='href' || /[\s\\\u0000-\u001f]/.test(value)) return false;
  if(/^\/[a-z/-]+(?:\?[^#]*)?$/.test(value) && !value.startsWith('//')) return true;
  if(/^mailto:[^?@]+@[^?@]+$/.test(value)) return true;
  if(!/^https?:\/\//.test(value)) return false;
  const url=new URL(value);
  return !url.username && !url.password;
}
function valid(node:unknown,depth=0):node is PolicyNode {
  if(typeof node==='string') return !node.includes('\0');
  if(depth>24 || !Array.isArray(node) || node.length!==3) return false;
  const [tag,attrs,children]=node;
  return tags.includes(tag) && attrs && typeof attrs==='object' && !Array.isArray(attrs)
    && Object.keys(attrs).every(key=>allowed(tag,key,attrs[key]))
    && Array.isArray(children) && (tag!=='br' || !children.length)
    && children.every((child:unknown)=>valid(child,depth+1));
}
function hasText(node:PolicyNode):boolean {
  return typeof node==='string' ? !!node.trim() : node[2].some(hasText);
}
function validBody(nodes:unknown):nodes is PolicyNode[] {
  if(!Array.isArray(nodes) || !nodes.every(item=>valid(item))) return false;
  const [heading,...rest]=nodes;
  return Array.isArray(heading) && heading[0]==='h2' && hasText(heading)
    && rest.some(item=>Array.isArray(item) && ['div','p'].includes(item[0]) && hasText(item));
}
function readPack(dir:string):Map<string,Copy>|undefined {
  if(!isAbsolute(dir)) return;
  try {
    const file=join(dir,'policies.json');
    const stat=lstatSync(file);
    if(!lstatSync(dir).isDirectory() || !stat.isFile() || stat.size>512*1024) return;
    const pack=JSON.parse(readFileSync(file,'utf8'));
    if(Object.keys(pack).length!==routes.length) return;
    const pages=new Map<string,Copy>();
    for(const path of routes) {
      const copy=pack[path];
      if(!copy || Object.keys(copy).length!==2 || typeof copy.title!=='string' || !copy.title.trim()
        || !validBody(copy.body)) return;
      pages.set(path,copy);
    }
    return pages;
  } catch {return;}
}
let pages:Map<string,Copy>|undefined;
export function reviewPolicy(request:Request,path:string) {
  if(!routes.includes(path) || !isWebReview(request.headers.get('host') || '')) return;
  if(!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405});
  pages ??= readPack(process.env.RE_REVIEW_POLICIES || '');
  const copy=pages?.get(path);
  if(!copy) return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});
  const alternates=(pairs.find(pair=>pair.includes(path)) || []).map(href=>({href,lang:lang(href)}));
  return {...copy,path,lang:lang(path),alternates};
}
