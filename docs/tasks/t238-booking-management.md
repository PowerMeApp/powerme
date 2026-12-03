# T238 — Booking management verification, 2026-12-03

Branch: `wp3/t238-booking-management`
Rebase base: `bfa6775879c7cf9472221bc39f6a429c75379e03` (T225, PR #358).

This record supersedes the old cleanup decision and its 24-test result. The booking changes are committed locally and rebased onto origin/main. Push and PR creation await the requested size-exception confirmation. No dependency change, UI work or deployment was performed.

## Implemented behavior and review

ReserveNow delivery is persisted before dispatch. Possible-delivery transport
failure or malformed response leaves an active 20000 VND hold and returns HTTP
202 delivery_unknown with lookup data and a one-time PIN. Explicit rejection or
known pre-dispatch offline state voids the booking. Pending/unknown delivery is
bounded by the stored expiry: recovery voids without a no-show fee and never
resends. Terminal state wins over delayed responses and duplicate receipts.

BR-P28 Operator cancellation is implemented locally, not deferred. Only an
authenticated active Operator assigned to the booking's current operator/site
can request it. Assignment and account state are rechecked inside the transaction.
A nonblank reason and validated Idempotency-Key are mandatory. Admin cancellation
remains 405 with Allow: OPTIONS. Scope/authentication precede payload validation.

Both driver and Operator cancellation intents are durable before dispatch; the
first pending intent wins. Operator sends PowerMe vendor DataTransfer Cancel
with actionId/number/gun. Matching reply evidence or a matching custom Outcome
cancelActionId can confirm free voiding. Bare Accepted remains unknown; standard
CancelReservation is used only for driver cancellation. No generic fallback or
unknown resend is permitted. Simulator persists cancelActionId before reply and
retains it across restart. Unconfirmed pending Operator cancellation expires
voided at zero fee; rejected/offline attempts retain ordinary policy and permit
only a fresh keyed retry. Replays preserve the action and conflicting payloads
are rejected. Settled fees are never refunded by this workflow.

Driver fees retain the 60-second grace, late cancellation 10000 VND and confirmed
no-show 20000 VND. Driver projections omit staff reason/actor and internal notes,
exposing safe cause/result/message_code instead. Note updates remain versioned
annotations; list/detail/history/child collections are bounded and scoped. Legacy
rows retain unknown snapshots/history rather than fabricated evidence. Verified
QR claims link the reservation once to the correct owner/vehicle/connector.

Migration 0046 adds delivery/expiry state, policy and vehicle snapshots, note audit,
status history, durable cancellation intents and same-reservation event FKs. Its
partial unique index enforces one pending intent. Recovery uses the existing
10-second scheduler, DB time, a 100-row batch and SKIP LOCKED without RPC resends.
See [ADR 0027](../adr/0027-reservation-delivery-and-operator-correlation.md), both
API contracts/OpenAPI files and the physical database document for wire/schema
semantics. Those existing WIP documents were reviewed and already describe this
implementation; their nonbooking contract objects are preserved.
## Previously documented upstream comparison

Previously documented read-only GitHub source/test review was supplied during
this cleanup; current SHAs match the previously recorded commits. No upstream
code was executed/copied and no dependencies were installed or changed.

| Reference | Fit, architecture, license and tradeoffs |
|---|---|
| [SteVe CancelReservationTask.java](https://github.com/steve-community/steve/blob/4cedbb6f35aeeb0ceeff1afe68b90b00728f5822/src/main/java/de/rwth/idsg/steve/ocpp/task/CancelReservationTask.java), [pinned source/test tree](https://github.com/steve-community/steve/tree/4cedbb6f35aeeb0ceeff1afe68b90b00728f5822) — ReservationRepositoryImplIT.java | Maintained Java/server reference, GPLv3+. Accepted default callback calls repository.cancelled; tests cover idempotent acceptance timestamp, cancelled/status timestamps, explicit used transaction FK, parent idTag/connector 0 and physical deletion. Useful read/audit/FK concepts; Java dependencies are unsuitable here. Physical deletion is not adopted because PowerMe preserves finance/audit ledger. It does not establish PowerMe's BR-P28 fee workflow or custom receipt semantics. |
| [MicroOcpp CancelReservation.cpp](https://github.com/matth-x/MicroOcpp/blob/ee1271b7e8d9bc8d67765c006ffdf9c022f117fe/src/MicroOcpp/Operations/CancelReservation.cpp), [tests/Reservation.cpp](https://github.com/matth-x/MicroOcpp/blob/ee1271b7e8d9bc8d67765c006ffdf9c022f117fe/tests/Reservation.cpp) | Maintained embedded C++ reference, MIT. Operation matches reservationId, clears and returns Accepted/Rejected only; no actor/reason/fee. Tests cover wrong-idTag blocking, correct-idTag linking, release/link on another connector, first cancel Accepted/Available, repeat Rejected, expiry and restart persistence. Useful device semantics, but not server authorization, financial reconciliation or durable staff audit. No embedded dependency adopted. |

PowerMe uses its existing pg transactions, RolesGuard, explicit privacy
projections and receipt/ledger logic. These server-owned security boundaries and
project-specific annotation/history code are retained; neither upstream is a
replacement architecture. Source ideas only were adapted, so no copied-code
license attribution obligation was introduced. Earlier local ETA/quote-token/
grace variants remain excluded.

## Integration check before rebase

The isolated harness used Node 24.22.1 and embedded PostgreSQL port 55439,
database powerme_test, with process-local TEMP/TMP. No environment secret file
was read. The harness stops its DB in finally; fixtures apply migration 0046.

Repo-relative command (from apps/csms): `node scripts/run-jest.cjs --runInBand --runTestsByPath
test/wf01-driver-charging.integration.test.ts
--testNamePattern=reservation|booking management|RFID|duplicate`.

Fresh result: **1 suite passed; 51 passed, 173 skipped, 224 total; exit 0;
83.785 seconds**. This includes real local simulator/OCPP correlated cancellation,
operator scope/authentication, idempotency/conflicts, first-pending races, delivery
uncertainty, restart/expiry bounds, late response protection, privacy, driver fee
regressions, note isolation, collections, QR linkage and selected RFID/duplicate
regressions. These are current execution results, not inherited worker claims.

## Policy and recovery check before rebase

`node scripts/run-jest.cjs --runInBand --runTestsByPath
src/sessions/reservation-window.spec.ts src/sessions/reservation-recovery.spec.ts`:
**2 suites passed; 10 passed, 10 total; exit 0; 5.894 seconds**. The logged recovery
error is intentional failed-sweep coverage; the test confirms subsequent recovery
and scheduler shutdown.

## Simulator check before rebase

`node --test simulator/d1-hmi/reservation-cancellation.test.mjs
simulator/d1-hmi/reservation-book.test.mjs simulator/d1-hmi/station-pending.test.mjs
simulator/d1-hmi/station-spec.test.mjs simulator/d1-hmi/rfid-loopback.test.mjs`:
**30 passed, 0 failed, 0 skipped; exit 0; 9.034 seconds**. Cancellation tests cover
validation, persistent correlation/replay, conflicting action and arrival/expiry
precedence; related reservation, station and RFID regressions passed.

## Type, build and formatting checks before rebase

- `node node_modules/typescript/bin/tsc --noEmit -p apps/csms/tsconfig.json`: exit 0.
- `node node_modules/typescript/bin/tsc -p apps/csms/tsconfig.build.json`: exit 0.
- Installed Prettier --check on all changed/untracked TypeScript and MJS files:
  passed. No dependency installation. SQL migration verified by integration tests.
- `git diff --check`: passed. Source code was unchanged after these executions.

## OpenAPI and baseline check before rebase

External read-only checker verifies YAML parsing, local references, booking response schemas and baseline preservation.
Obsolete assertions that prohibited Operator cancellation and demanded unchanged
create/cancel/receipt bodies were removed; no repo implementation was weakened.
Fresh execution exit 0:

- Driver: **45 paths, 5 booking paths, 603 resolved local references**.
- Operator/Admin: **106 paths, 7 booking paths, 1175 resolved local references**.
- Both YAML files parse; all local references resolve and booking responses have
  schemas. Original nonbooking path objects and original schema definitions equal
  ff475e7. Operator cancel is documented; Admin cancel has no advertised operation.
- AST comparison confirms bookingWindow, lateCancellation and quote unchanged.
  Tariff, ledger, credit availability, connector availability, 0042, session schema
  and policy-test files equal baseline; historical integration prefix is retained.
  Create/cancel/receipt intentionally changed and are verified behaviorally above.

## Limits

This completes the requested local WIP verification/documentation scope, not all
booking requirements. Compatible PowerMe simulator/firmware is required; standard
OCPP Accepted alone does not prove Operator effect. Notification is safe in-app
codes/polling, not push delivery, and no new alternatives/recommendation UI was
added. Existing 20000-credit admission and PIN/custom receipt fulfillment remain;
full BR-P24/BR-P29 alignment and RFID fulfillment association are outside this fix.
173 unrelated integration cases were skipped. The full suite, production
PostgreSQL 16, staging and physical hardware were not run. Embedded local PG and
local-reference checks are not production or full OpenAPI conformance validation.
Counts and page items use separate reads and can move under concurrent writes.
Committed locally on the original branch; no push, PR creation or staging deployment.

## Formatting-only close review before rebase

Restored ff475e7 text for unchanged OpenAPI mappings and comments. Full parsed
document equality before/after proves no contract semantic loss. Final minimal
diff: Driver +1406/-18; Operator/Admin +1885/-0. YAML parse, local-reference,
nonbooking preservation and git diff --check were rerun. Source code was unchanged;
prior fresh test executions above were not repeated. Test evidence is captured
from tool outputs (not relabeled historical .review logs); separate evidence
files identify the executed commands, output IDs, counts and current checks.

## Rebase onto T225 and migration numbering

Rebased the booking commit onto bfa6775 (T225, PR #358). Upstream migration
0043_charge_point_lifecycle_events.sql is unchanged; the unpublished booking
migration at that point was 0044_booking-management.sql, including the legacy history
boundary. Migration enumeration is filename-based; no hardcoded code/test path
needed changing. Both migrations apply in the fresh integration fixtures.

Only two documentation conflicts required manual resolution: retain both T225
and T238 sections in the management contract, and keep the disabled-connector
409 response alongside booking response schemas in Driver OpenAPI. Automatically
merged TypeScript retains availableConnector checks, shared dispatchChangeAvailability,
Admin lifecycle routing, and the upstream syncAvailability integration assertion.

Post-rebase checks use the same repo-relative commands documented above. Raw
logs are external review artifacts: t238-rebased-integration.log,
t238-rebased-unit.log, t238-rebased-simulator.log, t238-rebased-typecheck.log,
t238-rebased-build.log and t238-rebased-openapi.log. Empty compiler logs mean no
diagnostics; both compiler commands exited 0. Unit/recovery: 10 passed; simulator:
30 passed. Changed TS/MJS Prettier check and diff --check also passed.

Rebased OpenAPI check: Driver 45 paths / 5 booking paths / 604 local references;
Operator/Admin 112 paths / 7 booking paths / 1218 local references. All local refs
resolve; original nonbooking paths and schemas match bfa6775. The upstream 0043,
ledger/tariff/availability/policy sources and historical integration test prefix
are preserved. CI, staging deployment and hardware verification remain unrun.

Fresh post-rebase integration result: **1 suite passed; 51 passed, 173 skipped,
224 total; exit 0; 84.597 seconds**. This run applied upstream 0043 plus booking
0044 in isolated powerme_test and includes the local simulator/OCPP integration.
No physical charger frame log was captured or claimed.

## PR #363 CI and booking review follow-up

Booking now uses `0046_booking-management.sql`, following T228's 0044 and
T227's 0045. The migration and Drizzle schema index the cancellation actor and
both composite event foreign keys. The Operator/Admin OpenAPI uses the same
path-key and role notation as the rest of the contract, so the HTTP role matrix
exercises all booking routes.

Cancellation allows a one-second charge point clock offset. A driver cancellation
confirmed by the charge point without a timestamped receipt releases credit at
expiry without a no-show fee. Session linkage uses the verified arrival occurrence
for the PIN window, and attaching the reservation updates the session timestamp.

Local PostgreSQL 16 verification: 203 checks passed across both ERD suites and
the endpoint/role matrix. The 0044 → 0045 → 0046 migration stack applied to a
fresh database and applied zero migrations on the second run. The full WF-01
suite and reservation window/recovery passed 236 cases, including 44 cases in
the booking-focused run. The simulator passed 30 cases. Production hardware
and staging are pending.
