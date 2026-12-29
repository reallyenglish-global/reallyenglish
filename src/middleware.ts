import { defineMiddleware } from 'astro:middleware';
import { readFileSync } from 'node:fs';
import { redirectLocation } from './lib/redirect';
import { isWebReview } from './lib/review';
import { configuredBrand } from './lib/site';
import { normalizeRoute, sourceUrl } from '../apps/cms/src/seed/content-contract';
const redirects = new Map<string,{to:string,status:number}>();
// Redirect configuration only; page bodies always come from published Strapi.
if (process.env.PUBLIC_CONTENT_MANIFEST) {
  const manifest = JSON.parse(readFileSync(process.env.PUBLIC_CONTENT_MANIFEST,'utf8'));
  if (manifest.technicalSuccess !== true) throw new Error('incomplete_route_manifest');
  for (const row of manifest.redirects || []) {
    const from=new URL(row.from), to=new URL(row.to);
    if (!sourceUrl(row.from) || !sourceUrl(row.to) || ![301,302,303,307,308].includes(row.status)) throw new Error('invalid_route_redirect');
    redirects.set(normalizeRoute(from.pathname),{to:normalizeRoute(to.pathname),status:row.status});
  }
}
export const onRequest = defineMiddleware(async (context, next) => {
  const { method, headers } = context.request;
  const host = headers.get('host') || '';
  if (!['GET', 'HEAD'].includes(method) || configuredBrand(host)?.slug !== 'reallyenglish') return next();

  const { pathname, searchParams } = context.url;
  if (pathname === '/robots.txt' || pathname === '/sitemap.xml') {
    const shell = process.env.RE_CMS_SHELL === '1' && process.env.CMS_CONTENT_MODE === 'published'
      && process.env.CRM_MODE === 'demo';
    const local = /^localhost(?::\d+)?$/.test(host) && (shell || process.env.RE_MIRROR_PREVIEW === '1');
    if (local || isWebReview(host)) {
      const robots = pathname === '/robots.txt';
      return new Response(robots && method === 'GET' ? 'User-agent: *\nDisallow: /\n' : null, {
        status: robots ? 200 : 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    }
  }

  const redirect = redirects.get(pathname);
  if (!redirect) return next();
  return new Response(null, {
    status: redirect.status,
    headers: { Location: redirectLocation(redirect.to, searchParams), 'Cache-Control': 'no-store' },
  });
});
