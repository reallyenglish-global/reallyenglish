import type {APIRoute} from 'astro';
import {reviewResources} from '../../lib/resources';
import {resourceFiles} from '../../lib/resource-routes.mjs';
import {reviewAbout} from '../../lib/about';
import {aboutFiles} from '../../lib/about-routes.mjs';
import {reviewSolutions} from '../../lib/solutions';
import {solutionFiles} from '../../lib/solution-routes.mjs';
import {reviewCatalogue} from '../../lib/catalogue';
import {openAsBlob} from 'node:fs';
import {join,extname} from 'node:path';
import {files} from '../../lib/review-files.mjs';
import {reviewMedia,reviewCourses,courseFiles} from '../../lib/review-media';

const types:Record<string,string>={'.webp':'image/webp','.mp4':'video/mp4','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml'};
const missing=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
export const GET:APIRoute=async ({params,request})=>{
  const file=params.file || '';
  const catalogue=reviewCatalogue(request);
  const pack=resourceFiles.includes(file) ? reviewResources(request) : aboutFiles.includes(file) ? reviewAbout(request) : solutionFiles.includes(file) ? reviewSolutions(request) : catalogue?.images.has(file) ? catalogue : courseFiles.includes(file) ? reviewCourses(request) : files.includes(file) ? reviewMedia(request) : undefined;
  if (!pack) return missing();
  let blob:Blob;
  try {blob=await openAsBlob(join(pack.dir,file));} catch {return missing();}
  const headers=new Headers({'Content-Type':types[extname(file)],'Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox"});
  const match=/^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') || '');
  if (match) {
    const start=Number(match[1]);
    const end=match[2] ? Math.min(Number(match[2]),blob.size-1) : blob.size-1;
    if (start>end) {
      headers.set('Content-Range',`bytes */${blob.size}`);
      return new Response(null,{status:416,headers});
    }
    headers.set('Content-Range',`bytes ${start}-${end}/${blob.size}`);
    blob=blob.slice(start,end+1);
  }
  headers.set('Content-Length',String(blob.size));
  return new Response(blob,{status:match?206:200,headers});
};
