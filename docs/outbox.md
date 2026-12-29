# Local Twenty outbox rehearsal

Default `demo` and synchronous `twenty` are unchanged. This third mode is for
synthetic enquiries on one private development machine only. Never expose it
publicly, use real contact details (including in free text), or point it at a
production workspace. A reserved email domain is a guard, not anonymization.

## Run

- Use Node 24.22.3. Set `NODE_ENV=development` (or `test`),
  `CRM_MODE=twenty-outbox` and `CRM_OUTBOX_PATH` to the same absolute SQLite
  filename in both processes. Create its dedicated parent directory first,
  owned by the process user, mode 0700, outside the repository and web root,
  on encrypted persistent local disk. Use umask 077. No shared/network volumes,
  ephemeral containers, replicas or serverless functions. Node's built-in
  SQLite avoids adding a PostgreSQL driver to the Astro app.
- Bind Astro dev to loopback. Use the existing published CMS configuration
  (`CMS_CONTENT_MODE=published`, local `CMS_API_URL`, `CMS_READ_TOKEN`). Submit
  only through `localhost` or `127.0.0.1` with `@example.invalid` addresses.
  The normal origin, tenant, validation, consent and published page checks apply.
  For valid non-bot requests, HTTP 202 `mode: queued` means committed locally,
  not delivered. Reuse the same UUID and payload on retry. A changed payload
  returns 409; delivered duplicates return 202 `mode: delivered`. Storage errors
  and matching dead submissions return 502. No fallback to demo or direct send.
- Only the worker needs `TWENTY_BASE_URL` (literal `127.0.0.1` or `[::1]`
  HTTP(S) origin) and `TWENTY_API_KEY` for an isolated disposable instance with
  outbound mail off. Require the existing `websiteLeads` schema with **unique
  dedupKey**. Keep the same workspace throughout. Run from source, using the
  same account, every few seconds while rehearsing:

  ```sh
  mise exec node@24.22.3 -- node scripts/outbox-worker.mjs
  ```

Each invocation claims at most one due item. Output is `idle`, `delivered`,
`retry`, `superseded`, `dead` (exit 2), or `outbox_unavailable` (exit 1; check
configuration and disk). `idle` does not imply an empty queue. Inspect counts
only: `SELECT state, count(*) FROM outbox GROUP BY state;`.

A 60-second claim expires after a crash. Five total claims including crashes;
failed attempts back off 10/20/40/80 seconds from claim time. Delivery uses the
same filtered read/create/readback as synchronous mode, with the original
acceptance time as `consentAt`. Only a matching readback confirms delivery.
The unique key, not the lease, prevents duplicate CRM records. A lost final
response can leave a dead item already present remotely; reconcile before any
new synthetic submission. No automatic replay of dead items.

Queued payloads are plaintext. Terminal transitions clear the payload; worker
runs also expire queued items aged 24 hours. No timer runs when stopped.
Hashes and timing metadata persist for deduplication. Stop both processes and
remove the dedicated directory including journals after the exercise; exclude
it from logs, backups and source control. Unset the opt-in before restarting.

## Offline CI

```sh
mise exec node@24.22.3 -- node --test scripts/outbox.test.mjs tests/lead-endpoint.test.mjs
```

Uses disposable SQLite, synthetic requests, fetch doubles and a loopback HTTP
fixture, not a live CMS or Twenty workspace. This does not prove production
readiness, disk failover, CRM schema enforcement or downstream follow-up.
