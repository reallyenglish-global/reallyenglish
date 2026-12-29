-- Apply once, as the owner of the empty synthetic database.
-- Keep JSON text byte order: the payload hash depends on serialization order.
CREATE TABLE public.outbox (
  key text PRIMARY KEY,
  hash text NOT NULL,
  payload text,
  created bigint NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'delivered', 'dead')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  due bigint NOT NULL,
  crm_id text,
  CHECK ((state = 'delivered') = (crm_id IS NOT NULL)),
  CHECK ((state = 'queued') = (payload IS NOT NULL))
);
-- Non-sending test transport. A delivered job without a mailbox entry is pending.
CREATE TABLE public.test_mailbox (
  key text PRIMARY KEY REFERENCES public.outbox(key) ON DELETE CASCADE,
  crm_id text NOT NULL,
  recipient text NOT NULL,
  message text NOT NULL
);
CREATE INDEX outbox_due ON public.outbox (due, key) WHERE state = 'queued';
