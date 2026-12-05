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

## T238 mobile companion — backend discovery and policy preview, 2026-12-04

Scope: `wp3/t238-booking-mobile`, base `fbba6c7`. This section records the
backend-only follow-up, preserving the three inherited backend WIP files and
all mobile work owned by the companion worker. No commit, push, migration,
dependency/lock change, production seed or staging database operation.

### Contract and implementation

- `GET /api/driver/v1/stations?sort=price` sorts all filtered sites by current
  UNIT VND/kWh before LIMIT/OFFSET. It uses the latest effective schedule in
  the existing site-over-Operator scope, the server ICT minute and half-open
  time slots. Zero is valid, missing current prices are last, numeric site ID
  resolves ties. The existing daily maximum used for charging holds is unchanged.
- `charging_speed=ultra_fast` requires a compatible DC gun with KNOWN
  `connectors.max_power_kw >= 150`. When the CP rating is known it must also
  be >=150, equivalent to checking the minimum. Null gun capacity is excluded;
  null CP rating does not disqualify a known 150 kW gun. AC/type2, incompatible
  plugs and two 80 kW guns on a 160 kW CP do not qualify. Vehicle acceptance
  power is separate from this physical-capacity classification.
- Availability and power match the same gun before aggregation. With the
  ultra-fast filter the returned connectors contain only guns matching both
  filters, so ready AC cannot advertise a busy fast gun as available. Omitting
  charging_speed preserves ordinary compatible connector lists. `all`, empty,
  unknown and duplicate values are invalid. Text/radius/vehicle/paging remain
  composable with price or smart sort. No extra Vietmap request or client rank.
- Price ordering and the tariff preview share a captured ICT clock. A focused
  concurrent-edit test additionally reproduced a READ COMMITTED race where
  ordered prices 1000/2000 displayed as 3000/2000. Only price discovery now
  uses a READ ONLY REPEATABLE READ transaction to keep one snapshot until the
  database work ends. Vietmap calls remain outside the transaction; the
  existing no-SoC smart road-nearest flow and cancellation behavior are retained.
- Existing `POST /reservations/preview` adds `held_vnd:20000`,
  `late_cancel_fee_vnd:10000`, `no_show_fee_vnd:20000`,
  `free_cancel_grace_seconds:60`, `late_cancel_window_seconds:300`, and
  `policy_version:"eta-tariff-v1"` alongside ETA/buffer/hold/eligible.
  Shared constants retain the fee settlement and cancellation boundaries.
  Ceil road ETA +3 normal/off-peak or +5 peak, minimum 5 and maximum eligible
  15 minutes, remains unchanged. `eligible` describes ETA only, not credit
  admission; preview holds no money or connector. PIN/idempotency unchanged.

Driver OpenAPI is now 0.32.0. Remote main was checked read-only at
`749901e4bbf47630c17f0cebc7c1fd7fa6fdc055` and still has 0.31.0. If the other
0.32.0 contract in PR #376 merges first, reconcile the version to 0.33.0 at
rebase. Existing T229 and booking path/schema objects are retained.

### Proportionate upstream and threshold research

Reviewed actual official PostgreSQL source and regression tests at
[REL_16_6, commit 1f47e7b59b92c58eee6840325d1aaa6acee84194](https://github.com/postgres/postgres/commit/1f47e7b59b92c58eee6840325d1aaa6acee84194):
[executor/nodeLimit.c](https://github.com/postgres/postgres/blob/1f47e7b59b92c58eee6840325d1aaa6acee84194/src/backend/executor/nodeLimit.c)
consumes an ordered subplan stream and applies offset/count;
[regress/sql/limit.sql](https://github.com/postgres/postgres/blob/1f47e7b59b92c58eee6840325d1aaa6acee84194/src/test/regress/sql/limit.sql)
checks ORDER BY with LIMIT/OFFSET, bounds and ties.
[COPYRIGHT](https://github.com/postgres/postgres/blob/1f47e7b59b92c58eee6840325d1aaa6acee84194/COPYRIGHT)
is the PostgreSQL License. Read via HTTPS only; no upstream code copied or run.

This native SQL approach fits the existing pg architecture, global pagination
and parameterized trust boundary without a new service/dependency or license
obligation. It costs a current-tariff lookup across the filtered candidates;
client page sorting would miss cheaper later pages and was rejected. Existing
site-scoping and preview code are reused; there is no SQL identifier taken from
request data. The earlier pinned SteVe/MicroOcpp reservation comparison above
remains relevant to the unchanged booking lifecycle; another CSMS comparison
was unnecessary for this narrow ordering/filter addition.

The user-approved 150 kW DC threshold agrees with the official
[EAFO classification](https://alternative-fuels-observatory.ec.europa.eu/general-information/recharging-systems)
(Level 1 150 <= P <350; Level 2 >=350). Official Vietnamese-market context:
[EV One / Schneider Electric](https://ev-one.vn/tin-tuc/can-canh-tram-sac-xe-ien-ev-one-dung-cong-nghe-cua-schneider-electric-tai-viet-nam)
describes 120/150/180 kW variants and per-connector power sharing. This does
not guarantee instantaneous charging power. Repo fixtures already distinguish
Q7 DC150 gun 1=150 / gun 2=75 and Ruihua 160 models; no seed was changed.

### Discovery, policy and road regression checks

Node 24.22.1 with existing `.review/t229-deps/node_modules`; no installation.
Ignored harness: `apps/csms/tmp/t238-be/check.mjs`, task-only embedded PG17
cluster in `apps/csms/tmp/t238-be/pg`, loopback port 55483. Inherited DATABASE_URL
and MB03_TEST_DATABASE_URL were cleared before launch and replaced in the child
with this cluster's own URL. No .env file or existing T229/local/staging DB used.
The harness stops the cluster in finally. WF-01 requires the name powerme_test;
that database exists only in this task's separate cluster/port.

Command from apps/csms:
`node tmp/t238-be/check.mjs --runTestsByPath test/t238-station-discovery.integration.test.ts src/sessions/reservation-window.spec.ts src/sessions/reservation-recovery.spec.ts src/sessions/tariff-preview.spec.ts src/sessions/station-search-batch.spec.ts src/sessions/road-nearest.spec.ts`.
Fresh result: **6 suites, 45 tests passed**, no skips, 17.220 s (final rerun after formatting). Includes global
pagination from an initially last-page cheapest site, zero/current-vs-daily-max,
numeric 99/100 tie order, normal/peak and ICT midnight boundaries, effective and
expired site scope, missing current slot, per-gun 149.9/150/160/unknown limits,
AC/incompatibility/CP-total exclusion, same-gun availability and projected guns,
combined filters with smart/road-nearest, strict HTTP wire and zero routing
calls for price, concurrent tariff edit, policy/grace, recovery and existing
road-nearest request cancellation. Recovery's logged failed-sweep error is an
intentional test case. Before implementation the new filter/HTTP tests failed;
the concurrent-edit regression separately failed before the snapshot fix.

### API preservation check

Local-reference/baseline checker with installed js-yaml: Driver **46 paths,
616 references**; Operator/Admin **142 paths, 1511 references**. Both parse,
all local refs resolve. Every baseline path except the changed stations and
preview description is equal to fbba6c7; every baseline schema except additive
BookingPreview is equal. Original BookingPreview fields are unchanged; new
policy fields are required and typed. This is local schema/reference validation,
not a full OpenAPI conformance certification.

### Booking fee and uncertainty integration check

On this task's own loopback cluster, from apps/csms:
`node tmp/t238-be/check.mjs --runTestsByPath test/wf01-driver-charging.integration.test.ts --testNamePattern="reservation HTTP create|T220 reservation|booking management driver cancellation|reservation ReserveNow|reservation pending dispatch|reservation restart recovery|reservation HTTP uncertain|reservation offline PIN"`.
Fresh result: **1 suite passed, 13 passed / 217 skipped / 230 total**, 45.350 s,
explicit child exit 0. Includes the additive preview over HTTP, free and late
cancellation (10000), confirmed no-show once (20000), offline PIN, pending/unknown
delivery and restart recovery without a fee. Initial launch was rejected by the
existing powerme_test name guard before fixtures; the harness was corrected to
that name on the same task-only cluster, never an existing DB. This was a harness
setup failure, not a product change.

### Final build, types and formatting checks

- `node node_modules/typescript/bin/tsc --noEmit -p apps/csms/tsconfig.json`:
  exit 0 on final sources.
- `node node_modules/typescript/bin/tsc -p apps/csms/tsconfig.build.json`:
  exit 0 on final sources.
- Installed Prettier --check on all 12 owned changed/new source, test and
  documentation files: passed after formatting. Scoped `git diff --check`
  passed. Dependencies, lockfiles and migrations have no diff.
- Both OpenAPI files passed the preservation/reference check after the version
  bump. The new test file is intentionally untracked for parent review; no
  commit/push was requested or made. HEAD remains fbba6c7 on the scoped branch.

### Limits

No full unrelated integration run, PostgreSQL 16 run, staging, physical charger
or live Vietmap call is claimed by this backend follow-up. Production query
performance and concurrent changes across separate requests remain outside
these local fixture checks.