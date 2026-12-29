// Explicit recovery rehearsal, not a cache. Never fall back on a live 404.
import {mkdir, open, readFile, link, unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {projectPage,sanitizeContent,sha256,isHash} from '../apps/cms/src/seed/content-contract.ts';

function validate(path, raw) {
  const page=projectPage(raw);
  if(page.path!==path || sanitizeContent(page.contentHtml)!==page.contentHtml) throw Error('snapshot_page_mismatch');
  return page;
}

export async function capture(dir, paths, readPublished) {
  if(!paths.includes('/') || paths.length!==new Set(paths).size) throw Error('invalid_snapshot_inventory');
  const pages=[];
  for(const path of [...paths].sort()) pages.push(validate(path,await readPublished(path)));
  const text=JSON.stringify({format:1,brand:'reallyenglish',createdAt:new Date().toISOString(),pages});
  const digest=sha256(text);
  await mkdir(dir,{recursive:true,mode:0o700});
  const file=join(dir,`${digest}.json`), tmp=join(dir,`.pending-${randomUUID()}`);
  const handle=await open(tmp,'wx',0o600);
  try {
    try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
    await link(tmp,file); // Never overwrite an earlier generation.
    const directory=await open(dir,'r');
    try {await directory.sync();} finally {await directory.close();}
  } finally {await unlink(tmp);}
  return {file,digest,count:pages.length};
}

export async function restore(file, digest) {
  const text=await readFile(file,'utf8');
  if(!isHash(digest)||sha256(text)!==digest) throw Error('invalid_snapshot_digest');
  const doc=JSON.parse(text);
  if(doc.format!==1 || doc.brand!=='reallyenglish' || !Array.isArray(doc.pages)) throw Error('invalid_snapshot');
  const pages=new Map(doc.pages.map(p=>[p.path,validate(p.path,p)]));
  if(!pages.has('/') || pages.size!==doc.pages.length) throw Error('invalid_snapshot_inventory');
  return path=>pages.get(path);
}

export async function captureFromCms(dir, inventory, origin, token) {
  if(!token || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('private_rehearsal_only');
  const expected=new Map(inventory.map(item=>[item.path,item.contentHash]));
  return capture(dir,inventory.map(item=>item.path),async path=>{
    const url=new URL('/api/site/page',origin);
    url.search=new URLSearchParams({brand:'reallyenglish',path});
    const res=await fetch(url,{
      headers:{Authorization:['Bearer',token].join(' ')},
      redirect:'error', signal:AbortSignal.timeout(10000),
    });
    if(res.status!==200) throw Error('snapshot_source_unavailable');
    const body=await res.json();
    if(!isHash(body.contentHash) || body.contentHash!==expected.get(path)) throw Error('snapshot_source_changed');
    return body;
  });
}

// An isolated, read-only stand-in for a stopped CMS, using a fresh in-memory key.
export async function startRecovery(file,digest) {
  const read=await restore(file,digest);
  const token=randomBytes(32).toString('hex');
  const server=createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    if(req.headers.authorization!==`Bearer ${token}`) return res.writeHead(401).end();
    let url;
    try { url=new URL(req.url,'http://127.0.0.1'); } catch { return res.writeHead(400).end(); }
    if(req.method!=='GET'||url.pathname!=='/api/site/page'||url.searchParams.get('brand')!=='reallyenglish') return res.writeHead(404).end();
    const page=read(url.searchParams.get('path'));
    if(!page) return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(page));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {origin:`http://127.0.0.1:${server.address().port}`,token,close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();})};
}
