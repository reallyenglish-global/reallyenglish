import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isIPv4 } from 'node:net';
import { isDeepStrictEqual } from 'node:util';
import { sha256, isHash, normalizeRoute, sanitizeContent, projectPage } from './content-contract';

const brandData = { slug: 'reallyenglish', name: 'ReallyEnglish', logoText: 'reallyenglish', hostname: 'www.reallyenglish.com', primaryColor: '#135b4a', accentColor: '#d8f3e8' };
const known404 = new Set(['/blog/author/linkedin.com/in/richarddigitaledu', '/blog/author/richard-mchugh/page/linkedin.com/in/richarddigitaledu', '/blog/linkedin.com/in/richarddigitaledu']);

// Same canonical JSON as the crawler. Integrity, not independent release approval.
function canonical(value: any): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}

function prepare(item: any) {
  const page = projectPage({ ...item, externalKey: item.key, sourceUrl: item.source.url });
  const { fetchedAt, rawHash } = item.source;
  const footerLinks = item.footer?.links;
  if (item.brand !== brandData.slug || !isHash(rawHash) || typeof fetchedAt !== 'string' ||
      new Date(fetchedAt).toISOString() !== fetchedAt || page.path.includes('//') ||
      normalizeRoute(new URL(page.sourceUrl).pathname) !== page.path ||
      [page.title, page.locale, page.path, page.sourceUrl, page.canonical].some(s => s.length > 255) ||
      sanitizeContent(page.contentHtml) !== page.contentHtml || page.footer.html !== item.footer?.html ||
      !isDeepStrictEqual(page.navigation, item.navigation) || !isDeepStrictEqual(page.alternates, item.alternates) ||
      !Array.isArray(footerLinks) || !isDeepStrictEqual(projectPage({ ...page, navigation: footerLinks }).navigation, footerLinks) ||
      !Array.isArray(item.assets) || item.assets.some((a: any) => typeof a?.url !== 'string' || !['missing','remote','blocked'].includes(a.disposition))) {
    throw new Error('invalid_seed_page');
  }
  const data = { ...page, footer: { ...page.footer, links: footerLinks }, assets: item.assets,
    sourceFetchedAt: fetchedAt, sourceRawHash: rawHash, slug: sha256(page.path).slice(0, 32) };
  if (JSON.stringify(data).includes('\\u0000')) throw new Error('invalid_seed_text');
  return data;
}

function preflight(input: string) {
  try {
    const { manifestHash, ...m } = JSON.parse(input);
    if (m.version !== 1 || m.technicalSuccess !== true || !Array.isArray(m.pages) || !m.pages.length || m.pages.length > 1000 ||
        !Array.isArray(m.excluded) || !Array.isArray(m.pending) || m.pending.length || !Array.isArray(m.inventoryIssues) || m.inventoryIssues.length ||
        !Array.isArray(m.failed) || m.failed.some((f: any) => f.status !== 404 || !known404.has(f.path)) ||
        sha256(canonical(m)) !== manifestHash) throw new Error();
    const pages = (m.pages as unknown[]).map(prepare);
    if (new Set(pages.map(p => p.externalKey)).size !== pages.length) throw new Error();
    return { pages, manifestHash, excluded: m.excluded.length, failed: m.failed.length };
  } catch {
    throw new Error('invalid_seed_manifest');
  }
}

export async function seedPublicContent(strapi: any) {
  if (process.env.SEED_PUBLIC_CONTENT !== 'true') return;
  const env = process.env;
  const host = env.DATABASE_HOST || '';
  if (env.CI !== 'true' || env.GITHUB_ACTIONS !== 'true' || env.CMS_VERIFY_HOOK !== 'true' || env.HOST !== '127.0.0.1' ||
      env.DATABASE_CLIENT !== 'postgres' || env.DATABASE_NAME !== 'strapi' || env.DATABASE_URL ||
      (env.DATABASE_SCHEMA ?? 'public') !== 'public' ||
      !isIPv4(host) || !/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host) || !env.PUBLIC_CONTENT_MANIFEST) {
    throw new Error('seed_requires_disposable_ci');
  }
  const batch = preflight(await readFile(env.PUBLIC_CONTENT_MANIFEST, 'utf8'));
  const { pages, manifestHash, excluded, failed } = batch;
  const status = await strapi.db.transaction(async ({ trx }: any) => {
    // Unlike an importer-only mutex this also conflicts with ordinary table writes.
    await trx.raw('LOCK TABLE public.brands, public.pages IN SHARE ROW EXCLUSIVE MODE NOWAIT');
    const { rows: [target] } = await trx.raw(`SELECT host(inet_server_addr()) AS host,
      current_database() AS db, current_schema() AS schema,
      (SELECT count(*)::int FROM public.brands) AS brands,
      (SELECT count(*)::int FROM public.pages) AS pages`);
    if (target.host !== host || target.db !== 'strapi' || target.schema !== 'public') throw new Error('seed_target_mismatch');

    const brands = strapi.documents('api::brand.brand');
    const docs = strapi.documents('api::page.page');
    const store = strapi.store({ type: 'core', name: 'public-content' });
    const key = 'seed-v1';
    const receipt = await store.get({ key });
    const fresh = receipt === null && target.brands === 0 && target.pages === 0;
    if (!fresh && (receipt?.manifestHash !== manifestHash || target.brands !== 2 || target.pages !== 2 * pages.length)) {
      throw new Error('seed_conflict');
    }
    if (fresh) {
      const brand = await brands.create({ data: { ...brandData } });
      if (!brand?.documentId) throw new Error('seed_brand_missing');
      await brands.publish({ documentId: brand.documentId });
      for (const page of pages) {
        const created = await docs.create({ data: { ...page, brand: { connect: [{ documentId: brand.documentId }] } } });
        if (!created?.documentId) throw new Error('seed_page_missing');
        await docs.publish({ documentId: created.documentId });
      }
    }

    // Bind the receipt to actual Strapi output, including defaults, metadata, IDs,
    // relations and both publication states. Never infer ownership from a body hash.
    const fingerprints: string[] = [];
    const identities = new Map<string, string>();
    for (const status of ['draft', 'published']) {
      const brandRows = await brands.findMany({ status, populate: ['logo'], limit: 2 });
      const rows = await docs.findMany({ status, populate: ['brand'], sort: ['externalKey:asc'], limit: pages.length + 1 });
      if (!Array.isArray(brandRows) || brandRows.length !== 1 || !Array.isArray(rows) || rows.length !== pages.length) throw new Error('seed_conflict');
      const brand = brandRows[0];
      const byKey = new Map<string, any>(rows.map(row => [row.externalKey, row]));
      function check(id: string, row: any) {
        if (!row?.documentId || (status === 'published' && identities.get(id) !== row.documentId)) throw new Error('seed_conflict');
        identities.set(id, row.documentId);
        fingerprints.push(sha256(canonical(JSON.parse(JSON.stringify(row)))));
      }
      check('brand', brand);
      for (const page of pages) {
        const row = byKey.get(page.externalKey);
        check(page.externalKey, row);
        if (row.brand?.documentId !== brand.documentId || row.path !== page.path || row.locale !== page.locale ||
            row.contentHash !== page.contentHash || row.contentHtml !== page.contentHtml) throw new Error('seed_conflict');
      }
    }
    const value = { manifestHash, snapshot: sha256(canonical(fingerprints)) };
    if (!fresh && !isDeepStrictEqual(receipt, value)) throw new Error('seed_conflict');
    if (fresh) await store.set({ key, value });
    return fresh ? 'created' : 'unchanged';
  });
  if (env.PUBLIC_CONTENT_SEED_REPORT) {
    await mkdir(dirname(env.PUBLIC_CONTENT_SEED_REPORT), { recursive: true });
    await writeFile(env.PUBLIC_CONTENT_SEED_REPORT, JSON.stringify({ manifestHash, routes: pages.length, excluded, failed, status }));
  }
  strapi.log.info(`Public content seed ${status}: ${pages.length} pages`);
}
