import http from 'node:http';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';

const endpoint = 'http://127.0.0.1:19372/rest/websiteLeads';
const sha = value => createHash('sha256').update(value).digest('hex');
const messages = {
  en: {
    course: 'Synthetic course enquiry. Do not contact.', partnership: 'Synthetic partnership enquiry. Do not contact.',
    trial: 'Synthetic organisation trial request. Do not contact.',
  },
  'zh-cn': {
    course: '模拟课程咨询，请勿联系。', partnership: '模拟合作咨询，请勿联系。',
    trial: '模拟机构试用申请，请勿联系。',
  },
};

// Match src/pages/api/leads.ts field order and identity without importing Astro.
function synthetic({locale, topic, submissionId}) {
  // Canonical path for the declared intent, not a record of a page visit.
  const path = topic === 'trial' ? '/individual-org-direct' : '/contact-reallyenglish';
  const sourcePath = locale === 'en' ? path : `/zh-cn${path}`;
  const payload = {
    name: 'Review Synthetic', firstName: 'Review', lastName: 'Synthetic', email: 'review@example.invalid',
    companyName: 'Disposable Review', message: messages[locale][topic], brandSlug: 'reallyenglish',
    sourceUrl: `https://www.reallyenglish.com${sourcePath}`, sourcePath, locale, consent: true,
    consentVersion: 'website-enquiry-v1', submissionId: sha(`review-contact-v1\0${submissionId}`),
  };
  return {...payload, dedupKey: sha(`reallyenglish\0${payload.submissionId}`), payloadHash: sha(JSON.stringify(payload))};
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function parse(raw) {
  const text = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(raw);
  const data = JSON.parse(text);
  // Four flat scalar members cannot contain any other colon. Reject duplicate
  // keys (including JSON escape aliases) otherwise hidden by JSON.parse.
  if (!data || Object.keys(data).length !== 4 || text.split(':').length !== 5 ||
      !['en','zh-cn'].includes(data.locale) || !['course','partnership','trial'].includes(data.topic) ||
      data.consent !== true || typeof data.submissionId !== 'string' || !uuid.test(data.submissionId)) throw Error();
  return synthetic(data);
}

export function createBridge(key, transport = fetch, clock = () => performance.now()) {
  const admitted = [];
  let reserved = 0;
  let pending = 0;
  let tail = Promise.resolve();

  async function request(query, body) {
    const response = await transport(endpoint + query, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(3000),
      headers: {authorization: `Bearer ${key}`, 'content-type': 'application/json'},
      body: body && JSON.stringify(body),
    });
    if (body || !response.ok) {
      await response.body?.cancel();
      if (!response.ok) throw Error();
      return;
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      if ((size += chunk.length) > 262144) throw Error();
      chunks.push(chunk);
    }
    const result = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks)));
    const rows = result.data?.websiteLeads;
    const page = result.pageInfo ?? result.data?.pageInfo;
    const total = result.totalCount ?? result.data?.totalCount;
    if (!Array.isArray(rows) || (page && page.hasNextPage !== false) || result.errors?.length ||
        (total != null && total !== rows.length)) throw Error();
    return rows;
  }

  async function deliver(lead) {
    const query = '?' + new URLSearchParams({filter: `dedupKey[eq]:${lead.dedupKey}`, limit: '2'});
    const lookup = async () => {
      const rows = await request(query);
      if (rows.length > 1 || rows.some(row => row.dedupKey !== lead.dedupKey ||
          typeof row.id !== 'string' || !row.id.trim())) throw Error();
      return rows[0];
    };
    let row = await lookup();
    if (row && row.payloadHash !== lead.payloadHash) return 409;
    if (!row) {
      const inventory = await request('?limit=64');
      // One writer. Reserve before POST, including uncertain outcomes.
      reserved = Math.max(reserved, inventory.length);
      if (reserved >= 64) return 429;
      reserved++;
      const consentAt = new Date().toISOString();
      // POST can fail after commit. Never issue a blind second write.
      try { await request('', {...lead, consentAt}); } catch { /* reconcile below */ }
      row = await lookup();
      if (!row || Date.parse(row.consentAt) !== Date.parse(consentAt)) return 502;
    }
    if (typeof row.consentAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(row.consentAt) ||
        !Number.isFinite(Date.parse(row.consentAt)) ||
        !Object.entries(lead).every(([k,v]) => row[k] === v)) return 502;
    return 200;
  }

  const server = http.createServer({
    maxHeaderSize: 8192, headersTimeout: 4000, requestTimeout: 5000, connectionsCheckingInterval: 1000,
  }, async (req, res) => {
    function reply(status) {
      res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store', connection: 'close'});
      res.end(JSON.stringify({delivered: status === 200}));
    }
    const now = clock();
    while (admitted.length && now - admitted[0] >= 60000) admitted.shift();
    if (admitted.length >= 24) return reply(429);
    admitted.push(now);
    if (req.url !== '/submit') return reply(404);
    if (req.method !== 'POST') return reply(405);
    const types = req.headersDistinct['content-type'];
    if (types?.length !== 1 || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(types[0]) ||
        req.headers['content-encoding'] !== undefined) return reply(415);
    if (Number(req.headers['content-length']) > 512) return reply(413);
    let lead;
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req.iterator({destroyOnReturn:false})) {
        if ((size += chunk.length) > 512) return reply(413);
        chunks.push(chunk);
      }
      lead = parse(Buffer.concat(chunks));
    } catch { return reply(400); }
    if (pending >= 4) return reply(429);
    pending++;
    // Serialize inventory and create together. Never retain an unbounded queue.
    const task = tail.then(() => res.destroyed ? 503 : deliver(lead)).catch(() => 502);
    tail = task;
    const status = await task;
    pending--;
    reply(status);
  });
  server.maxConnections = 16;
  server.maxRequestsPerSocket = 1;
  server.setTimeout(55000);
  return server;
}

if (import.meta.main) {
  const unavailable = () => {
    process.stderr.write('review bridge unavailable\n');
    process.exitCode = 1;
  };
  try {
    const directory = process.env.CREDENTIALS_DIRECTORY;
    // Do not let Node route built-in fetch through an environment proxy.
    if (!directory || !isAbsolute(directory) || process.env.NODE_USE_ENV_PROXY === '1' ||
        process.env.NODE_OPTIONS?.includes('use-env-proxy') || process.execArgv.some(x => x.includes('use-env-proxy'))) throw Error();
    const key = readFileSync(join(directory, 'twenty-key'), 'utf8').trim();
    if (!/^[\x21-\x7e]{1,8192}$/.test(key)) throw Error();
    createBridge(key).once('error', unavailable).listen(19371, '127.0.0.1');
  } catch { unavailable(); }
}
