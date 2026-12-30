import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createBridge } from '../scripts/review-contact-bridge.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
const sample = () => ({ locale: 'en', topic: 'course', consent: true, submissionId: randomUUID() });
const list = rows => Response.json({data: {websiteLeads: rows}, pageInfo: {hasNextPage: false}});
async function fixture(t, intercept = () => {}, clock) {
  const rows = [], calls = [];
  const server = createBridge('offline', async (address, options) => {
    const url = new URL(address);
    const filter = url.searchParams.get('filter');
    const call = {url, filter, ...options};
    calls.push(call);
    const replacement = await intercept(call, rows);
    if (replacement) return replacement;
    if (options.method === 'POST') {
      const row = {...JSON.parse(options.body), id: randomUUID()};
      rows.push(row);
      return Response.json({data: {createWebsiteLead: row}}, {status: 201});
    }
    return list(rows.filter(row => !filter || filter === `dedupKey[eq]:${row.dedupKey}`));
  }, clock);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  async function send(input, path = '/submit', headers = {}, method = 'POST') {
    const result = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: {'content-type':'application/json', ...headers},
      body: typeof input === 'string' ? input : JSON.stringify(input),
    });
    assert.deepEqual(await result.json(), {delivered: result.status === 200});
    return result.status;
  }
  return {rows, calls, send};
}

test('creates only a synthetic CI lead and verifies by unique key, including on retry', async t => {
  const {send, rows, calls} = await fixture(t);
  const input = sample();
  assert.equal(await send(input), 200);
  assert.equal(await send(input), 200);
  assert.equal(rows.length, 1);
  const {id, consentAt, dedupKey, payloadHash, ...payload} = rows[0];
  assert.ok(Number.isFinite(Date.parse(consentAt)));
  assert.deepEqual(payload, {
    name:'Review Synthetic', firstName:'Review', lastName:'Synthetic', email:'review@example.invalid',
    companyName:'Disposable Review', message:'Synthetic course enquiry. Do not contact.',
    brandSlug:'reallyenglish', sourceUrl:'https://www.reallyenglish.com/contact-reallyenglish',
    sourcePath:'/contact-reallyenglish', locale:'en', consent:true, consentVersion:'website-enquiry-v1',
    submissionId:digest(`review-contact-v1\0${input.submissionId}`),
  });
  assert.equal(payloadHash, digest(JSON.stringify(payload)));
  assert.equal(dedupKey, digest(`reallyenglish\0${payload.submissionId}`));
  assert.deepEqual(calls.map(c => c.method), ['GET','GET','POST','GET','GET']);
  for (const c of calls) {
    assert.equal(c.url.origin + c.url.pathname, 'http://127.0.0.1:19372/rest/websiteLeads');
    assert.equal(c.redirect, 'error');
    assert.ok(c.signal instanceof AbortSignal);
    assert.equal(c.headers.authorization, 'Bearer offline');
    assert.ok(!`${c.url}${c.body}`.includes(input.submissionId));
  }
  for (const i of [0,3,4]) {
    assert.equal(calls[i].filter, `dedupKey[eq]:${dedupKey}`);
    assert.equal(calls[i].url.searchParams.get('limit'), '2');
  }
});
test('rejects invalid JSON, duplicates, extra fields, wrong types and non-v4 IDs before any CRM call', async t => {
  const {calls, send} = await fixture(t);
  const input = sample();
  for (const body of [null, [], '{', {}, {...input, consent: 'true'}, {...input, consent:false},
    {...input, locale: 'zh'}, {...input, topic:'constructor'}, {...input, topic:['course']},
    {...input, message:'free text'}, {...input, submissionId:[input.submissionId]},
    {...input, submissionId:'12345678-1234-1234-8123-123456789012'},
    {...input, submissionId:'12345678-1234-4234-1123-123456789012'},
    JSON.stringify(input).replace('{','{"con\\u0073ent":false,'),
  ]) assert.equal(await send(body), 400);
  assert.equal(await send(input, '/submit?debug'), 404);
  assert.equal(await send(input, '/submit', {}, 'PUT'), 405);
  assert.equal(await send(input, '/submit', {'content-type':'text/plain'}), 415);
  assert.equal(await send(input, '/submit', {'content-encoding':'gzip'}), 415);
  assert.equal(await send(' '.repeat(513)), 413);
  assert.equal(calls.length, 0);
});

test('fixed bilingual topic mapping; changing topic or locale on retry conflicts', async t => {
  const {rows,send} = await fixture(t);
  for (const locale of ['en','zh-cn']) for (const topic of ['course','partnership']) {
    const input = {...sample(),locale,topic};
    assert.equal(await send(input, '/submit', {'content-type':'application/json; charset=utf-8'}), 200);
    const row = rows.at(-1);
    assert.equal(row.locale, locale);
    assert.equal(row.sourcePath, locale === 'en' ? '/contact-reallyenglish' : '/zh-cn/contact-reallyenglish');
    assert.equal(row.sourceUrl, 'https://www.reallyenglish.com' + row.sourcePath);
    assert.match(row.message, locale === 'en' ? new RegExp(topic) : topic === 'course' ? /课程/ : /合作/);
    assert.equal(await send({...input, topic:topic === 'course' ? 'partnership' : 'course'}), 409);
    assert.equal(await send({...input, locale:locale === 'en' ? 'zh-cn' : 'en'}), 409);
  }
  assert.equal(rows.length, 4);
});
test('trial intent fixes localized source and message and retains the existing retry identity', async t => {
  const {rows, calls, send} = await fixture(t);
  for (const [locale, sourcePath, message] of [
    ['en', '/individual-org-direct', 'Synthetic organisation trial request. Do not contact.'],
    ['zh-cn', '/zh-cn/individual-org-direct', '模拟机构试用申请，请勿联系。'],
  ]) {
    const input = {...sample(), locale, topic:'trial'};
    assert.equal(await send(input), 200);
    const original = {...rows.at(-1)};
    const {id, consentAt, dedupKey, payloadHash, ...payload} = original;
    assert.equal(payload.locale, locale);
    assert.equal(payload.message, message);
    assert.equal(payload.sourcePath, sourcePath);
    assert.equal(payload.sourceUrl, 'https://www.reallyenglish.com' + sourcePath);
    assert.equal(payload.submissionId, digest(`review-contact-v1\0${input.submissionId}`));
    assert.equal(dedupKey, digest(`reallyenglish\0${payload.submissionId}`));
    assert.equal(payloadHash, digest(JSON.stringify(payload)));
    assert.equal(await send(input), 200);
    for (const topic of ['course','partnership']) assert.equal(await send({...input, topic}), 409);
    assert.equal(await send({...input, locale:locale === 'en' ? 'zh-cn' : 'en'}), 409);
    assert.deepEqual(rows.at(-1), original);
  }
  assert.equal(calls.filter(c => c.method === 'POST').length, 2);
  assert.equal(rows.length, 2);
});

test('trial rejects near matches and client-supplied content or attribution before lookup', async t => {
  const {send, calls} = await fixture(t);
  const input = {...sample(), topic:'trial'};
  for (const topic of ['Trial','trial ',' trial','trial\n','trial-request',['trial'],null]) {
    assert.equal(await send({...input, topic}), 400);
  }
  for (const extra of [{locale:'zh-CN'}, {consent:false}, {sourcePath:'/individual-org-direct'},
    {sourceUrl:'https://www.reallyenglish.com/individual-org-direct'}, {message:'override'}, {email:'override'}]) {
    assert.equal(await send({...input, ...extra}), 400);
  }
  assert.equal(await send(JSON.stringify(input).replace('{','{"to\\u0070ic":"course",')), 400);
  assert.equal(calls.length, 0);
});

test('trial fails closed on altered source fields at creation and retry even with matching hash', async t => {
  for (const change of [{sourcePath:'/contact-reallyenglish'},
    {sourceUrl:'https://www.reallyenglish.com/zh-cn/individual-org-direct'}]) {
    const {send, calls} = await fixture(t, (call, rows) => {
      if (call.filter && rows.length) return list([{...rows[0], ...change}]);
    });
    const input = {...sample(), topic:'trial'};
    assert.equal(await send(input), 502);
    assert.equal(await send(input), 502);
    assert.equal(calls.filter(c => c.method === 'POST').length, 1);
  }
});

test('never trusts create acknowledgement, malformed results, partial pages or oversize responses', async t => {
  for (const bad of [row => list([{...row,id:''}]), row => list([{...row, consentAt:'2020-01-01T00:00:00Z'}]),
    row => list([{...row, consent:false}]), row => list([{...row, dedupKey:'other'}]),
    row => list([{...row, message:'different'}]), row => list([row,row]), () => list([]),
    row => Response.json({data:{websiteLeads:[row]}, pageInfo:{hasNextPage:true}}),
    row => list([{...row, large:'x'.repeat(262145)}]), () => new Response('not-json'),
    () => new Response('offline', {status:503}), () => {throw Error('offline');}]) {
    const {send} = await fixture(t, (call,rows) => rows.length ? bad(rows[0]) : undefined);
    assert.equal(await send(sample()), 502);
  }
});

test('malformed initial lookup cannot authorize a write', async t => {
  const {calls,send} = await fixture(t, () => list({length:0}));
  assert.equal(await send(sample()), 502);
  assert.equal(calls.length, 1);
});

test('ambiguous create reconciles by independent read; retries detect drift', async t => {
  const {send, rows} = await fixture(t, (call,rows) => {
    if (call.method === 'POST') {
      rows.push({...JSON.parse(call.body), id:randomUUID()});
      throw Error('lost reply');
    }
  });
  const input = sample();
  assert.equal(await send(input), 200);
  rows[0].sourcePath = '/';
  assert.equal(await send(input), 502);
  assert.equal(rows.length, 1);
});
test('rolling 24 requests per minute, independent of supplied forwarding headers', async t => {
  let now = 0;
  const {send,calls} = await fixture(t, undefined, () => now);
  for (let i=0; i<24; i++) assert.equal(await send({}), 400);
  now = 59999;
  assert.equal(await send(sample(), '/submit', {'x-forwarded-for':'192.0.2.1'}), 429);
  assert.equal(calls.length, 0);
  now++;
  assert.equal(await send(sample()), 200);
});

test('concurrent retries issue one POST; final inventory slot cannot be oversubscribed', async t => {
  const {send,calls,rows} = await fixture(t, async () => new Promise(r => setTimeout(r, 5)));
  const input = sample();
  assert.deepEqual(await Promise.all([send(input),send(input)]), [200,200]);
  assert.equal(calls.filter(c => c.method === 'POST').length, 1);
  while (rows.length < 63) rows.push({id: randomUUID()});
  assert.deepEqual((await Promise.all([send(sample()),send(sample())])).sort(), [200,429]);
  assert.equal(rows.length, 64);
  assert.equal(await send(input), 200);
});

test('uncertain writes consume capacity even when not yet visible', async t => {
  const {rows, send} = await fixture(t, call => call.method === 'POST' ? new Response(null,{status:503}) : undefined);
  while (rows.length < 63) rows.push({id:randomUUID()});
  assert.equal(await send(sample()), 502);
  assert.equal(await send(sample()), 429);
});
test('CLI fails closed without systemd credential directory and emits no details', async () => {
  const {spawnSync} = await import('node:child_process');
  const {fileURLToPath} = await import('node:url');
  const script = fileURLToPath(new URL('../scripts/review-contact-bridge.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], {env:{}, encoding:'utf8', timeout:3000});
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'review bridge unavailable\n');
});
test('rejects non-timestamp consent evidence on retry', async t => {
  const {rows,send} = await fixture(t);
  const input = sample();
  assert.equal(await send(input), 200);
  rows[0].consentAt = '1'; // Date.parse accepts this as January 2001.
  assert.equal(await send(input), 502);
});

test('inconsistent inventory count blocks creation', async t => {
  const {send,calls} = await fixture(t, c => !c.filter ? Response.json({
    data:{websiteLeads:[]}, totalCount:64, pageInfo:{hasNextPage:false},
  }) : undefined);
  assert.equal(await send(sample()), 502);
  assert.ok(!calls.some(c => c.method === 'POST'));
});
