# Optional analytics for the marketing preview

## Chinese aliases (separate, disabled rollout)

Only the isolated alias renderer may set `RE_CN_GTM=1`. Leave it unset until
both published containers have automatic user-provided data collection and
Enhanced Measurement off. Verify the actual scripts with requests intercepted
before allowing analytics through the aliases’ CSP. Never relax preview CSP.
Unset the flag and restart the alias renderer to roll back; verify no panel
or Google requests in a fresh session and one with earlier permission.

The proxy supplies a fixed upstream host. Only the browser selects GTM:
`https://www.reallyenglish.cn` → `GTM-KF6WF86M` and
`https://www.reallyenglish.com.cn` → `GTM-WLVS5JN8`. This mode replaces,
not supplements, the preview loader. Skip URLs with queries, fragments,
referrers or form inputs. The container owns the page view; recheck destinations,
cookies, consent withdrawal and URL redaction after container changes.

## Direct preview stream

**Off by default.** This is for the ReallyEnglish demo preview only. It does not enable analytics on www, partner sites, localhost, policy pages, the CMS shell or lead forms. Do not enable it without privacy, security and deployment approval.

## What visitors control

On an eligible page, **Allow** and **Decline** are equally available. Open **Analytics settings** below the navigation to change the choice. The controls and storage warnings use the page language (English, Simplified Chinese, Malay, Vietnamese or Portuguese).

This uses **basic consent mode**: no Google script, preconnect, analytics queue or consent ping before opt-in. GPC or Do Not Track overrides a stored grant. Both choices use this origin’s local storage (`review-analytics-v1:<measurement ID>`). Allow also requires a matching first-party consent cookie (`__Host-review-consent-<measurement ID>`, Secure, SameSite=Strict, path `/`, 180 days). It records a choice, not a visitor identifier. A stale grant alone cannot start analytics, including after clearing cookies or upgrading from the earlier single-record design.

Declining removes the confirmation, sets Google's disable flag, clears queued commands and attempts to delete the host-only GA cookies. The page reloads to unload the tag after a safe withdrawal. If local storage cannot be updated or cleared, the page writes and verifies a non-grant (`failed`) in the consent cookie and displays a warning. Tabs use storage events and BroadcastChannel where available. Withdrawal cannot retract requests already in flight or data already sent.

If **both** stores refuse changes, the page disables analytics without automatically reloading. It also tries to protect a manual reload of that history entry. No page can guarantee persistence across new visits or notify disconnected tabs if the browser prevents all writes and messaging. If a warning appears, close other preview tabs and clear this site's data in browser settings to remove earlier permission.

Only clean, allowlisted pages without forms qualify. Query strings and fragments, or a referrer with a query, fragment or unreviewed path, prevent startup. Return directly to the clean preview homepage to change settings if a page has no controls.

## Data and deployment gates

- Use a **separate test GA4 property and web stream**, never the live site's measurement ID. Disable Enhanced Measurement (including history page views, form interactions, outbound clicks, search and downloads), user-provided data collection, Google signals, advertising features, linked ad destinations, cross-domain measurement and additional tags. Confirm those settings in Google Admin. A valid ID format does not prove property ownership or isolation.
- The application disables automatic page views, denies ad storage, ad user data and ad personalization, and sets `cookie_domain: none` with Secure/SameSite=Lax. It queues one manual `page_view` per eligible document and only `language_switch`, `trial_click`, `contact_click` and `course_click` for recognized local links. Selecting the current language does not count as a switch. Clicks are not conversions or leads. Parameters are a fixed language, a page category, a synthetic `/review/<category>` location and an empty referrer. No link text, form fields, raw URLs, query strings or hashes are supplied.
- The Google script runs in the page and can access its contents. A real connection exposes network/browser information to Google; the SDK can add identifiers and automatic lifecycle events. The local test is **not** proof of wire payloads or Google configuration. Review notices, retention, access, transfers and cookie policy first. Keep sensitive content, credentials and personal data out of preview pages and URLs. Do not enable on a preview containing restricted material without explicit clearance for third-party processing.
- Require HTTPS on exactly `web.reallyenglish.com`, with the original Host preserved, that host mapped to `reallyenglish` in `BRAND_HOST_MAP`, and both `CMS_CONTENT_MODE=demo` and `CRM_MODE=demo`. Preserve DNT and Sec-GPC headers. Do not cache or share HTML across hosts, signal states or configurations. Review CSP and network controls for the Google tag and approved Analytics collection endpoints; never loosen them globally or add preconnect hints.
- Only following approval, set runtime `RE_REVIEW_GA4=1` **and** `RE_REVIEW_GA4_TEST_ID` (a `G-` prefix plus ten uppercase letters/digits from the separate stream) on the preview server and restart it. The ID becomes public in eligible HTML; it is not an API secret. Do not put it in source, CI or shared deployment defaults.
- Before admitting visitors, use approved synthetic traffic to inspect actual browser requests and cookies and the isolated stream. Check no Google traffic before consent, after decline or on excluded pages, one page view per eligible load, no personal data, no extra destinations, no parent-domain cookies, and withdrawal across tabs. Stop if any check fails.

**Rollback:** unset both runtime variables, restart preview instances, purge any cached HTML, and verify new loads have no settings, tag or Google traffic. Refresh or close already open pages; a server switch cannot unload existing browser code. Clear preview site data if resetting grants before another trial. Handle any retained test data in the property separately.

## Offline verification

After `npm ci` and `npm run build` with the pinned Node version:

- `node scripts/review-analytics-test.mjs --server-only` checks SSR isolation and localized copy; `node scripts/policy-test.mjs` checks script-free policies with the switch on.
- `node scripts/review-analytics-test.mjs` also runs Chromium. Use the existing full-site CI Playwright installation or set `MIRROR_PLAYWRIGHT_MODULE` to an installed Playwright module with Chromium. No Google account, ID or credentials are needed. Requests are intercepted before navigation, the application is served from loopback, and only a synthetic tag stub is fulfilled. All other external requests are blocked.
