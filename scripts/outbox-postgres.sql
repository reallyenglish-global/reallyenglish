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
  CHECK ((state = 'queued') = (payload IS NOT NULL))
);
CREATE INDEX outbox_due ON public.outbox (due, key) WHERE state = 'queued';
