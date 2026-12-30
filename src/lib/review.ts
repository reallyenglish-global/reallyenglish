import {configuredBrand} from './site';

export function isWebReview(host: string) {
  return /^web\.reallyenglish\.com(?::443)?$/i.test(host)
    && configuredBrand(host)?.slug === 'reallyenglish'
    && process.env.CMS_CONTENT_MODE === 'demo' && process.env.CRM_MODE === 'demo';
}

export function syntheticContact(host: string) {
  return process.env.RE_REVIEW_CONTACT === 'synthetic' && isWebReview(host);
}

export function showMirror(host: string, url: URL) {
  return isWebReview(host) || (/^localhost(?::\d+)?$/.test(host)
    && process.env.RE_MIRROR_PREVIEW === '1' && url.searchParams.get('mirror-preview') === '1');
}

export const reviewSuffix = (host: string) => isWebReview(host) ? '' : '?mirror-preview=1';
