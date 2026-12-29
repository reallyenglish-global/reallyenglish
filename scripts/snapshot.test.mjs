import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readFile, writeFile, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sha256} from '../apps/cms/src/seed/content-contract.ts';
import {capture, restore, startRecovery, captureFromCms} from './snapshot.mjs';

const page = path => ({path,externalKey:sha256(`reallyenglish\0${path}`),locale:'en',title:'Title',description:'',
  contentHtml:'<p>Published</p>',contentHash:sha256('<p>Published</p>'),alternates:[],navigation:[],footer:{html:''},
  sourceUrl:`https://www.reallyenglish.com${path}`,canonical:`https://www.reallyenglish.com${path}`});

test('publish only complete releases and retain an immutable recovery point',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'cms-snapshot-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const paths=['/','/course'];
  const {file,digest}=await capture(dir,paths,page);
  assert.equal((await stat(file)).mode & 0o777,0o600);
  const read=await restore(file,digest);
  assert.equal(read('/course').title,'Title');
  assert.equal(read('/draft'),undefined);
  await assert.rejects(capture(dir,paths,path=>path==='/'?page(path):null));
  await assert.rejects(capture(dir,paths,()=>page('/')));
  await assert.rejects(capture(dir,['/','/'],page));
  await assert.rejects(capture(dir,paths,path=>({...page(path),contentHtml:'<p>Changed</p>'})));
  await assert.rejects(restore(file,'0'.repeat(64)));
  const next=await capture(dir,['/'],page);
  assert.equal((await restore(next.file,next.digest))('/course'),undefined);
  assert.equal((await restore(file,digest))('/course').title,'Title');
  const server=await startRecovery(file,digest);
  try {
    assert.equal((await fetch(server.origin+'/api/site/page')).status,401);
    const saved=await captureFromCms(join(dir,'rehearsal'),paths.map(page),server.origin,server.token);
    await assert.rejects(captureFromCms(dir,paths.map(page),server.origin,'wrong'));
    await assert.rejects(captureFromCms(dir,[page('/'),page('/draft')],server.origin,server.token));
    await assert.rejects(captureFromCms(dir,[{...page('/'),contentHash:'0'.repeat(64)}],server.origin,server.token));
    assert.equal(saved.count,2);
  } finally { await server.close(); }
  const text=await readFile(file,'utf8');
  await writeFile(file,text+' ');
  await assert.rejects(restore(file,digest));
});
