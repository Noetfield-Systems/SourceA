# F2 security-gated commissioning: Executive Governor and Graph Studio

SourceA Issue #74 identified **unverified public ingress**. The patch adds signed, expiring, body-bound, tenant-scoped workload identities and replay protection for the mutating Governor endpoint. It does **not** create a GitHub execution permit, grant writes, or authorize a general Founder OS mission.

## Signed service identity
For each request to a v1 endpoint, the caller sends X-SourceA-Claims (base64url JSON) and X-SourceA-Signature (base64url HMAC-SHA256 of the claims string). The exact audience, method, URL path, tenant query, body SHA-256, scope, nonce, issue time and expiry are cryptographically bound. The maximum token lifetime is 90 seconds. Missing identities fail with 401; missing/short issuer secrets with 503. The Governor Durable Object atomically consumes each signed POST nonce; duplicate requests return 409 before work begins.

The signed service identity is restricted by **caller and action**, not merely by a valid HMAC. Today only `governor.run.create/read` for the explicitly admitted caller classes is allowed, and a create request must be a `webpage.repair.requested` event with `payload.task_type=webpage_repair`. Graph Studio publishes/runs are intentionally **not** authorized for existing service callers. This does not authorize new Founder mission classes or multi-tenant Company OS.

Tenant scope is explicitly configured through `SOURCEA_GRAPH_ALLOWED_ORGS`, `SOURCEA_N8N_ALLOWED_ORGS`, and `SOURCEA_FOUNDER_ALLOWED_ORGS`, all pinned to `sourcea` in both Workers' `wrangler.toml`. The current Governor has one fixed Runway tenant, so adding another org string must fail closed until a real per-tenant mapping and isolated canonical state are independently commissioned. Exact body `org`/`organization_id` and nested payload selectors must match the signed tenant. No wildcards, implicit tenant grants, or cross-org signed requests.

Governor POST nonces are now consumed via the existing DO storage `transaction()` API to atomically reject same-nonce replays. The nonce ledger remains a security projection, not a work or decision SSOT.

An application-level service identity is not an ActionPermit. Existing Governor webpage-repair task policy and Founder action/tenant/budget permits remain separately required and uncommissioned.

## Provisioning BEFORE production deployment
In Cloudflare Worker secrets, set:
- Governor SOURCEA_GRAPH_CALLER_KEY: distinct 48+ char random secret for the Graph Studio service-binding caller.
- Governor SOURCEA_N8N_CALLER_KEY: distinct 48+ char random secret for n8n.
- Governor SOURCEA_FOUNDER_CALLER_KEY: distinct 48+ char secret for Founder OS when that caller is actually commissioned.
- Graph Studio SOURCEA_GRAPH_TO_GOVERNOR_KEY: exactly the SAME value as Governor SOURCEA_GRAPH_CALLER_KEY; used only server-side.
- Graph Studio SOURCEA_N8N_CALLER_KEY and SOURCEA_FOUNDER_CALLER_KEY: caller-specific ingress secrets as intended.
- Graph Studio SOURCEA_GRAPH_ALLOWED_ORIGIN: an exact trusted HTTPS origin; otherwise cross-origin JS is denied.
- n8n SOURCEA_N8N_CALLER_KEY: same secret as the Governor n8n key; never copy it to client JS.

No secrets are present in this PR, logs, response bodies or test fixtures apart from deterministic fake values. Do not merge/deploy until every active caller has keys, signed clients, and controlled roll-out; the old Graph Studio browser app is not yet adapted for authenticated server-side API calls. Its static assets remain public, but direct /v1/* requests will be denied without trusted service identity.

Use separate staged hostnames to check auth from outside Cloudflare: unsigned POST/GET 401, wrong token 403, expired 403, body mismatch 403, wrong tenant 403, unsupported signed event 403, token replay 409, and a valid bounded webpage-repair request admitted under existing policy.

**Controlled deployment acceptance order:**
1. Inventory the actual Cloudflare account's current Worker routes, Access/WAF rules and both public `workers.dev` origins; keep production untouched until verified.
2. Set distinct caller secrets through Cloudflare's secret manager **without echoing them into GitHub or chat**, confirm matching secrets for n8n and Graph Studio's trusted server-side service binding, and rotate any reused secrets.
3. Stage Governor on a separate hostname with explicit SourceA-only tenant policy; execute negative HTTP probes from an independent network. An unsigned request that reaches the Durable Object is a release blocker.
4. Migrate the Graph Studio browser to an authenticated, server-side session/BFF transport before deploying the Graph API restrictions. Its currently shipped `apps/graph-studio-web/app.js` calls `/v1/*` directly and is **not compatible** with signed service-only ingress.
5. Run positive signed n8n/Graph service-to-service calls, replay/expiry/tenant/action negative cases and a real authorized existing `webpage_repair` request; capture sanitized HTTP status, Worker deployment SHAs and receipt.
6. Only after the identity chain passes should a separate, explicit policy decision admit a Founder GoalContract. Signing a request does not mint a `DecisionRecord`, `NAC WorkPacket`, or `Permit`.

**Current verification status:** GitHub CI (unit, source and Wrangler dry-run) passes on the candidate branch. No Cloudflare secrets, Access rules, remote deployment or live negative probe have been confirmed in this PR. Do not close Issue #74 or claim Governor authentication is live solely from CI. Inspect both custom domains and workers.dev endpoints for bypasses. Cloudflare Access/WAF still needs independent inspection.

## Negative scope
- No GitHub write credentials, executor, or production code change are enabled.
- No unrestricted browser key, wildcard CORS or authentication bypass.
- No reuse of a model provider key as an action permit.
- No claim that mere signature authentication resolves SourceA Issue #74. It is one required layer; permit binding and independent verification remain.

## Graph Studio browser migration (2026-11-09 candidate; NOT YET DEPLOYED)

Graph Studio now has an **in-Worker** same-origin `/api/studio/*` session BFF, not a parallel service, using a cryptographically verified Cloudflare Access JWT. The browser never receives `SOURCEA_GRAPH_TO_GOVERNOR_KEY`, the Governor service identity or a general action permit.

Before enabling the candidate Worker in isolated **staging**, inspect the actual Cloudflare account and create/configure a protected Access application for the correct Graph Studio hostname:

- `SOURCEA_ACCESS_TEAM_DOMAIN`: the **exact** `<team>.cloudflareaccess.com` issuer hostname.
- `SOURCEA_GRAPH_ACCESS_AUD`: that Access application's audience tag (not a wildcard).
- `SOURCEA_GRAPH_ACCESS_ALLOWED_EMAILS`: explicit comma-separated **lowercase** approved operator addresses, 1–25 entries; no defaults.

These are configuration values, **not** secrets to place in front-end JS. Real Access JWTs must be verified with the team's `/cdn-cgi/access/certs` keys (RS256, pinned issuer/audience, expiry, account allowlist). The Worker fails with HTTP 503 when configuration or certificate verification is unavailable; unsigned requests return 401. Browser POST `/api/studio/blueprints/validate` requires same-origin `Origin`, JSON and `X-SourceA-Studio-Request: 1`; query selector and cross-site requests are denied.

Currently commissioned browser actions are **GET registry**, **GET golden blueprint**, **GET existing graph run**, and **POST validate blueprint**. UI buttons **Publish/Run are disabled** because neither a valid Access session nor a valid HMAC is an action authorization. The existing **service-to-service** `/v1/*` interface remains separately HMAC protected. Do not open browser publish/run until there is a real Governor DecisionRecord, scoped permit, WorkPacket, budget and independently verified executor.

After safely provisioning a separate staging hostname with a staging Access application, verify unsigned read 401, forged/tampered/expired JWT deny, tenant/query deny, CSRF deny, publish/run 403, Access-approved read/validate success and **no requests with client-visible HMAC**. Before touching existing public Workers, audit custom-domain and workers.dev bypass paths and confirm rollback. The previous UI's direct `/v1/*` calls are now removed in the candidate branch.

Do not close SourceA #74 until all original acceptance requirements (including production Worker ingress policy, WAF/Access review, negative replay, valid service and Governor permit tests) have externally acquired receipts.

## Validation
Run with Node 22:
- node --test scripts/security/sourcea-scoped-ingress.test.mjs packages/n8n-nodes-sourcea/tests/shared.test.js
- PR CI: SourceA scoped Governor ingress security

### Repository coding action class — source-only, disabled
The existing Governor DO owner has a private internal source factory for a bounded repository-coding state machine using its exact existing storage transaction (no endpoint, public RPC, env enable flag, new key/store/resource, or additional caller scope). Existing webpage ingress continues to reject unsupported actions and generic protected_file_write stays forbidden. To activate, the actual canonical Founder/Company owner must commission independently authenticated exact owner approval/DecisionRecord and NAC WorkPacket readback, designated signer/runner, independent artifact verification and tenant mapping. The class accepts only the exact repository/project/tenant, immutable base, explicit file paths, literal reviewed apply+commit/npm gates, manifest and patch digests, one bounded reservation, expiry and owner-approved policy. It reserves once by approval/idempotency/reservation key in the same DO canonical transaction, issues a paired lease, reads exact ActionPermit only while claimed, verifies distinct independent receipt with exact new head/diff/paths and actual bounded cost, and persists terminal/expired/replay state. No model or bearer authority. Existing webhook/service HMAC is ingress authentication only, not a coding permit. Existing cached webpage `canonical_version` must be reconciled before an internal route is enabled. The SQLite fixture uses the same storage transaction interface, actual file close/reopen and distinct ephemeral fixture Ed25519 keys; none is a live owner credential or issued live permit. See new source qualification test. No deployment or route change authorized.

The repository-coding owner approval/WorkPacket now also binds the exact downstream Runtime CodingWork digest separately from its own canonical digest, and the approved candidate binding names that digest, manifest and WorkPacket. Ordered apply+install+test/build operations cannot be reordered under the same approval. The independent terminal receipt requires exact downstream digest, changed head/paths, manifest/patch/diff/duration and measured cost. Source-only local combined qualification uses actual Runtime and Studio modules; active hosted issuer remains uncommissioned.

## Durable repository-coding lease / resource lifecycle (source candidate)

The existing Governor canonical transaction accepts runner-signed checkpoint references only through the commissioned trust port, and persists digest, monotonic sequence, lease identity and cumulative elapsed time/cost. The original permit, WorkPacket runtime limit, reservation and runner's expiry are upper bounds. Exact replays are idempotent; changed, stale, out-of-scope, cross-tenant and over-budget progress is rejected. An exhausted positive budget disables further permit resolution; independently verified final artifact and actual cost are still required, and final cost cannot fall below checkpoint cost. One authorized attempt only: reconnect/replay is not permission to repeat execution or claim a new lease. Runner must own durable artifacts and stop on denied permits. No browser route or production activation, no separate scheduler.

Design references: [LangGraph checkpoint persistence](https://docs.langchain.com/oss/javascript/langgraph/checkpointers) and [Fly.io demand-based runtime lifecycle](https://docs.fly.io/launch/autostop-autostart). These motivate bounded checkpoint recovery and idle compute, not a provider migration. Existing runtime remains responsible for actual demand-driven start/stop, checkpoint artifact store and measured usage. Signed progress is not a final independent receipt. The no-code Graph Studio review digest must still resolve to owner-reviewed Company OS admission and Governor approval through the existing authoritative bridge; do not treat the review as authority.

## Native verified successor admission (source candidate)

The opt-in private Governor workflow mode requires the canonical independently authenticated owner plan and each separate stage approval, exact WorkPacket and reservation. Up to 100 stages, with bounded dependency graph, no cycles, no missing predecessor, unique request digests, and total budget no greater than the owner-authorized plan reservation ceiling. The native canonical transaction admits a stage exactly once only when every predecessor has a verified independent receipt and the initiating receipt belongs to a predecessor. Atomic same-stage replay returns the existing permit; no new lease or authority. A stage records digest and predecessor receipt references in its same owner record. A failed verifier or missing receipt blocks its successors. Standalone admission cannot bypass the dependency gate in workflow-required mode. No queue or scheduler added: the existing source-owned WorkBoard event adapter still must deliver the independently verified receipt to this private method using its real authenticated owner trust port; no public route or production activation. The fixture executes 100 canonical admission/claim/verification stages with fanout/join, double replay, invalid receipt, cycle, budget and restart; these are local signed fixtures, not hosted jobs or real external provider calls.
