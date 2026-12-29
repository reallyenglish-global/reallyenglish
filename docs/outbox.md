# Local Twenty outbox rehearsal

Default `demo` and synchronous `twenty` are unchanged. Both outbox modes are for
synthetic enquiries on one private development machine only. Never expose it
publicly, use real contact details (including in free text), or point it at a
production workspace. A reserved email domain is a guard, not anonymization.

## Run

- Use Node 24.22.3. Set `NODE_ENV=development` (or `test`),
  `CRM_MODE=twenty-outbox` and `CRM_OUTBOX_PATH` to the same absolute SQLite
  filename in both processes. Create its dedicated parent directory first,
  owned by the process user, mode 0700, outside the repository and web root,
  on encrypted persistent local disk. Use umask 077. No shared/network volumes,
  ephemeral containers, replicas or serverless functions. This mode uses
  Node's built-in SQLite; the PostgreSQL driver is loaded only on opt-in.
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

## PostgreSQL variant (disposable local rehearsal only)

For the automated rehearsal below, run as a non-root user with `pg_config`,
`initdb` and `pg_ctl` from the same PostgreSQL installation (tested on 18).
Use a short, absolute, shell-safe `TMPDIR`. No database setup, connection URL,
credentials, CMS or Twenty instance is needed. The test starts a fresh server
in a private temporary directory with TCP disabled, verifies its data path,
creates a non-superuser database owner, applies `scripts/outbox-postgres.sql`,
then stops the server and removes the directory. Never use a shared server.

For a manual synthetic exercise, follow that same test fixture's initialization
on encrypted local disk. Use `CRM_MODE=twenty-outbox-postgres` in both processes
and `CRM_OUTBOX_SOCKET` (absolute canonical path to the owner's 0700 socket
**directory**) instead of `CRM_OUTBOX_PATH`. The dedicated cluster name, role
and database must each be `twenty_synthetic`, Unix socket port 5432, no TCP.
Use a literal loopback IP for the published CMS as well as the worker endpoint.
Apply the schema once before starting; the application never creates tables or
falls back to another store. Do not switch stores mid-exercise: they have
independent histories. Remove all disposable data including WAL after stopping;
clearing a column does not erase old tuples or backups.

Workers skip locked rows, commit a lease before HTTP and check the attempt
number when recording results. Delivery is at least once until the retry limit,
not an exactly-once guarantee. The test kills a worker after a loopback fixture
records a create, advances the persisted lease and races two worker processes.
It checks one POST and a matching readback, not a live CRM uniqueness constraint.

## Offline CI

```sh
mise exec node@24.22.3 -- node --test scripts/outbox.test.mjs scripts/outbox-postgres.test.mjs tests/lead-endpoint.test.mjs
```

Uses disposable SQLite and PostgreSQL, synthetic requests, fetch doubles and a loopback HTTP
fixture, not a live CMS or Twenty workspace. This does not prove production
readiness, disk failover, CRM schema enforcement or downstream follow-up.
## Disposable receipt and notification gate

Recreate the disposable cluster with the current schema; this is not an upgrade for persistent databases.
The hosted full-site acceptance job submits English and Chinese contact forms to a second loopback Astro process. It forces a failed delivery, waits for the scheduled retry, then runs a fresh worker against the isolated Twenty instance and independently reads the matching record. A queued response is not a CRM receipt.

`node scripts/test-notice.mjs` consumes one verified PostgreSQL delivery using `TEST_NOTICE_RECIPIENT` (CI: `owner@example.invalid`). A delivered row without a `test_mailbox` entry remains eligible across restarts. The mailbox uses the outbox key to avoid duplicate captures and stores the record reference, not lead content. It is destroyed with the temporary database. No external mail is sent. There is no live worker schedule, dead-letter alerting, SMTP acceptance or human inbox proof. The public review host stays in demo mode.
