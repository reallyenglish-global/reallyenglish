# Private QA: offline rendering only

This is a review package, not a deployment target. It does not change the local
Kind overlay or run via `make deploy`. No standalone `kustomization.yaml` is
checked in here: rendering the directory directly must fail rather than inherit
local images. The wrapper stages named local base resources, QA patches and
policies in a temporary directory and uses only `kubectl kustomize` with an
empty kubeconfig. No registry lookup, Secret read, image build or apply.

## Offline checks

From the repository root with Python 3, PyYAML 6 and kubectl (tested with
embedded Kustomize 5.7.1):

```sh
python3 -B -m unittest discover -s k8s/overlays/qa -v
```

Tests use process-generated `.invalid` image references with real Kustomize;
they do not emit a deployment bundle. They check both workloads, selectors,
private services, network rules, published-only CMS wiring, demo CRM, storage,
security contexts, probes and refusal of drift. They are separate from local
Kind tests and do not establish admission, image provenance or live isolation.

## Approved inputs only

For a later, separately approved **render**, supply two complete image
references to the wrapper. The caller must verify the release record, source
revision, image contents, provenance and registry approval independently.
There are no defaults, tag fallbacks or registry credentials. Use DNS registry
names without ports, paths ending in `reallyenglish-web` and `reallyenglish-cms`
respectively, and distinct `@sha256:` digests (64 lowercase hex characters).

```sh
python3 k8s/overlays/qa/render.py \
  --approved-website "$APPROVED_WEBSITE_IMAGE" \
  --approved-cms "$APPROVED_CMS_IMAGE"
```

The CLI checks syntax and workload mapping, not authorization. It emits YAML
only after both rendered images match exactly and the remaining object set
matches `REVIEWED_SHAPE`. This is a drift check, not a signature: `shape()`
sorts documents by kind/name, removes only the two checked image fields and
hashes canonical JSON. When base resources, patches or tooling change, review
the full synthetic diff and rerun isolation tests before updating that constant.
Never pipe output to an apply command.

## Dependencies and boundaries for a future private rehearsal

- Reserve `reallyenglish-qa` for trusted QA workloads only. Require restricted
  admission, namespace RBAC (including port-forward and exec), an enforcing
  NetworkPolicy CNI, reviewed DNS labels, no other additive allow policies,
  and no automatic public routes or injected workloads. Establish policies
  before starting workloads. Verify actual packet paths, node exceptions and
  DNS behavior separately; ClusterIP and a rendered policy are not proof.
- Use approved loopback-only access to Astro as `http://localhost:4321`.
  This host enables the existing published CMS shell, not mirror preview.
  No public hostname, Ingress, external Service or admin route is provisioned.
  Website ingress is denied; Strapi only permits website pods on TCP 1337.
  Policy is L4, not an admin path filter. Restrict operator access separately;
  internal HTTP needs an approved protected transport before real use.
- Provision **outside this package** the `qa-cms-reader` Secret with only
  `CMS_READ_TOKEN` shared by Astro and Strapi, and `qa-cms-runtime` for Strapi
  alone (required keys in `patches.yaml`). Use independent QA-only material.
  Check for absent or empty keys out of band; no Secret values belong here.
- Require an isolated PostgreSQL Service `cms-db` on 5432 backed by same-namespace
  pods labelled `app.kubernetes.io/name=cms-db`, database `strapi_qa`, verified
  TLS for `cms-db`, restricted database access and a writable `qa-cms-uploads`
  PVC for UID/GID 1000. Neither database nor claim is created. Confirm recovery
  and backup procedures before any schema changes or editorial work.
- No CI seed, import, verification hook, outbox or live CRM. Use approved
  synthetic published content; without it a healthy process may still serve a
  404 or 503. Verify `/health`, Strapi `/admin`, published page reads, draft
  denial, secret isolation, denied network flows and restart persistence under
  separate approval. Roll back only to recorded compatible image pairs with a
  tested data recovery plan; never delete the namespace as a rollback.
