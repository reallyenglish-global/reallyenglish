# Synthetic contact review bridge

Disposable sandbox only. This is **not** the Astro lead endpoint, an outbox, a production integration or evidence of mail delivery. It sends no mail. Use one bridge process as the only writer in an isolated, synthetic-only workspace with mail and automations disabled. Provision `websiteLeads` separately using `scripts/ci/twenty-schema.mjs` (including the non-null unique `dedupKey` without a default). Do not point the proxy at another workspace or an external service.

## Parent integration

- Node **24.22.3**, built-ins only. Service entry: `node scripts/review-contact-bridge.mjs` (use the pinned Node executable). Supply the systemd `LoadCredential` named `twenty-key`; the entry reads only `$CREDENTIALS_DIRECTORY/twenty-key`. No key on the command line, in site code or in an environment variable. Disable Node environment proxying and diagnostic logging. The adapter has no request/response logs. Also disable body, query, authorization and header logging in surrounding proxies.
- Listen: `127.0.0.1:19371` only. Protect the review site and route just `POST /submit` via a trusted same-origin frontend/proxy. Enforce access and Origin there. No browser access to Twenty. The bridge always uses `http://127.0.0.1:19372/rest/websiteLeads` through the parent's fixed sandbox transport proxy (`Host: localhost:3000` upstream); preserve query, method, JSON and Authorization. No redirects. Canonical website URLs below are stored strings, never fetched.
- Send `Content-Type: application/json` with exactly `{locale, topic, consent: true, submissionId: crypto.randomUUID()}` serialized as JSON. `locale` is `en` or `zh-cn`; `topic` is exactly `course`, `partnership` or `trial`. Retain that lowercase v4 UUID **in memory** for retries of the same selection. Never send names, notes, addresses or analytics. No duplicate keys, encodings or extra fields. UTF-8, 512 bytes maximum.
- Only `200 {"delivered":true}` means verified. Application errors return `{"delivered":false}`: 400 invalid, 404 path, 405 method, 413 size, 415 media, 409 ID reused with another payload hash, 429 limit, 502 unverifiable. A transport failure or 502 may follow a committed write; retry the **same** ID, never infer absence. No background replay.

## Independent readback for the parent

Use a fresh test UUID and a trusted server-side verifier, not browser credentials. Follow `scripts/ci/verify-leads.mjs` with the extra hash below. Do not print requests, rows, keys, identifiers or hashes. Report counts and equality checks only.

1. Let `H(s)` be lowercase hex SHA-256 over UTF-8. In JS, `storedId = H('review-contact-v1\0' + submissionId)`; `dedupKey = H('reallyenglish\0' + storedId)`. Each `\0` is one NUL byte. The namespace is fixed server-side, stable across restarts, not a secret. Never query by the browser UUID.
2. GET the fixed endpoint above with `new URLSearchParams({filter: 'dedupKey[eq]:' + dedupKey, limit: '2'})`, bearer authorization and redirects disabled. Require a successful response and `data.websiteLeads` array, no next page, matching `totalCount` if supplied. Initially require zero rows. Submit via the frontend and independently repeat the GET. Require exactly one row with a nonempty `id` and matching `dedupKey`.
3. Compare these fields strictly, in this insertion order for `payloadHash = H(JSON.stringify(payload))`: `name` = `Review Synthetic`, `firstName` = `Review`, `lastName` = `Synthetic`, `email` = `review@example.invalid`, `companyName` = `Disposable Review`, `message` from the table, `brandSlug` = `reallyenglish`, `sourceUrl` = `https://www.reallyenglish.com` + `sourcePath`, `sourcePath` as below, `locale` as selected, `consent` = boolean true, `consentVersion` = `website-enquiry-v1`, `submissionId` = `storedId`. Check `payloadHash` separately. `consentAt` must be an ISO timestamp; on a new write the bridge compares its exact instant to the value it sent. Do not include `id`, `dedupKey`, `payloadHash` or `consentAt` in the payload hash.
4. Retry unchanged and read again: require one row, same `id`, `consentAt`, hashes and fields. Change topic or locale with the same UUID: require 409 and unchanged readback. Restore both original values when retrying. The bridge does the filtered GET before creating, discards the POST body and checks a fresh GET even after an ambiguous POST. It never trusts an acknowledgement alone.

The bridge derives the source path from the declared topic and locale. It does not infer intent from a click or record a page visit. Only `trial` maps to the organisation trial page. Clients cannot supply source fields or messages.

| Locale | Source path | course | partnership |
| --- | --- | --- | --- |
| en | `/contact-reallyenglish` | Synthetic course enquiry. Do not contact. | Synthetic partnership enquiry. Do not contact. |
| zh-cn | `/zh-cn/contact-reallyenglish` | 模拟课程咨询，请勿联系。 | 模拟合作咨询，请勿联系。 |

| Locale | Source path | trial |
| --- | --- | --- |
| en | `/individual-org-direct` | Synthetic organisation trial request. Do not contact. |
| zh-cn | `/zh-cn/individual-org-direct` | 模拟机构试用申请，请勿联系。 |

## Limits and offline verification

Global per process: 24 admitted requests per rolling 60 seconds (including invalid attempts), 16 sockets, one request per socket, four pending deliveries including the active one. CRM operations are serial, each with a 3-second deadline; GET bodies are capped at 256 KiB. No local files of submissions or durable queue. Before creating, the bridge checks unfiltered `GET ?limit=64` and reserves one of **64 total workspace lead slots**, counting prior rows and uncertain attempts. Existing matches can still be verified at capacity. A partial inventory fails closed. Rate and uncertain reservations are in memory; drain in-flight work and reconcile ambiguous writes before restarting. Do not run multiple writers or remove rows during review. Dispose of the sandbox after review.

```sh
MISE_OFFLINE=1 mise exec node@24.22.3 -- node --test tests/review-contact-bridge.test.mjs tests/content/twenty-schema.test.mjs
```

The tests use ephemeral IPv4 loopback listeners and an injected offline Twenty transport. They do not use credentials, exercise a deployed proxy, or verify a live sandbox. Full-site CI runs these adapter checks and the browser test with a stubbed relay before provisioning its disposable services.
