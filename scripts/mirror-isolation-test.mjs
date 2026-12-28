import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
let hits=0;
const cms=http.createServer((req,res)=>{hits++;res.writeHead(503);res.end('Synthetic CMS unavailable');});
await new Promise(r=>cms.listen(0,'127.0.0.1',r));
const child=spawn(process.execPath,['dist/server/entry.mjs'],{env:{...process.env,HOST:'127.0.0.1',PORT:'0',RE_MIRROR_PREVIEW:'1',CRM_MODE:'demo',CMS_CONTENT_MODE:'published',CMS_API_URL:`http://127.0.0.1:${cms.address().port}`,CMS_READ_TOKEN:'synthetic-local-test'},stdio:['ignore','pipe','pipe']});
let logs='';child.stdout.on('data',c=>logs+=c);child.stderr.on('data',c=>logs+=c);
try{
 let port;for(let i=0;i<100;i++){port=Number(logs.match(/127\.0\.0\.1:(\d+)/)?.[1]);if(port)break;if(child.exitCode!==null)throw Error(logs);await delay(100);}assert.ok(port,logs);
 const response=await new Promise((resolve,reject)=>http.get({hostname:'127.0.0.1',port,path:'/?mirror-preview=1',headers:{host:`localhost:${port}`}},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode,body}));}).on('error',reject));
 assert.equal(response.status,200,'mirror independent of CMS availability');assert.match(response.body,/Passionate about helping/);assert.equal(hits,0,'mirror must not contact configured CMS');
 console.log('PASS: published-mode mirror bypasses configured CMS; zero backend requests');
 const trial = await new Promise((resolve,reject)=>http.get({hostname:'127.0.0.1',port,path:'/individual-org-direct',headers:{host:`localhost:${port}`}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject));
 assert.equal(trial,503,'ordinary trial requests must still reach published CMS');
 assert.equal(hits,1);
 console.log('PASS: ordinary trial route reaches CMS');
}finally{child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),delay(3000)]);if(child.exitCode===null)child.kill('SIGKILL');await new Promise(r=>cms.close(r));}
