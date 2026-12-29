# Campaign redirects and review crawlers

Only GET and HEAD on configured ReallyEnglish hosts use the exact-path manifest map.
Manifest endpoints must still be validated, query-free source URLs. A request cannot
select a host, destination, tenant or preview through campaign parameters. Redirects
retain the configured status and use `Cache-Control: no-store` to avoid reusing
campaign-specific locations.

Only `utm_source`, `utm_medium`, `utm_campaign`, `utm_content` and `utm_term`
(exact lowercase after decoding) are forwarded. Drop every occurrence of a repeated
key. Each decoded value must be nonblank, at most 128 UTF-16 code units, and contain
only Unicode letters, marks, numbers, ordinary spaces or `._~+&-`. URLSearchParams
re-encodes values; use `%2B` for literal plus. Unknown keys, including click IDs and
preview controls, are dropped. Use public campaign labels, never personal data.
This is not support for functional query aliases such as pagination.

Nonmatches continue to Astro unchanged. Campaign fields are not added to canonical
or alternate links. Published content and metadata remain the CMS renderer’s concern.

On configured ReallyEnglish `localhost`, `RE_MIRROR_PREVIEW=1` or the published
review shell (`RE_CMS_SHELL=1`, `CMS_CONTENT_MODE=published`, `CRM_MODE=demo`)
reserves `/robots.txt` (disallow all) and `/sitemap.xml` (404) for the entire review
host. The exact web review host gets the same policy in dual demo mode.
These are crawler hints, not access control or a guarantee of de-indexing.
Keep review access protected. No production sitemap is inferred from the manifest.

Run `node --test scripts/redirect-test.mjs` under the pinned Node 24 after installing
root dependencies. The tests use a synthetic redirect fixture and the real middleware
with a stand-in for Astro’s virtual module. They do not start Astro or contact a CMS.
