# Time-left phase 2 — station wait and ranking

Base/source research: [phase 1](mb-time-left-phase1.md). User-approved extension: [ADR-0023](../adr/0023-time-left-arrival-wait.md).

Implemented: four set queries for every candidate connector; timed/history/guarded live single-epoch
energy and fresh SoC milestone. Canonical amount projection remains unsupported in the station batch
(canonical_cost_batch_unavailable); valid history or explicit brief fallback is used. Endpoint/progress
retain canonical tariff support. No dependency, financial mutation, job or migration.

wait_at_arrival subtracts server ETA only for charging_end. bulk_soc and Finishing retain brief source.
Legacy est_wait_min is upper bound. Best connector is reconsidered after Route ETA. Existing consent,
reach, provider budget, concurrency/cache/deadline and fallback behavior are preserved.

TDD: arrival helper 3 failures →3 passed; Route reselection 1 failure →4 passed; batch absent 1 failure
→pass. PostgreSQL coverage includes 50 connectors/exactly four queries, source parity (timed, supported
energy, history, SoC), energy reset rejection, stale/offline and public data minimization. HTTP regression
checks preserve independently refreshed estimate clocks while still comparing cached road results.

EXPLAIN (FORMAT JSON), embedded PostgreSQL 17 fixture with 50 timed connectors: top nodes Nested Loop
(cost 925.09, rows 50), Aggregate (9.73,1), Sort (57.91,1), Aggregate (34.27,1). These are planner costs,
not measured latency. Timed candidates are excluded from telemetry/energy parameter sets. Existing
session/meter indexes are reused; completed-history window and cumulative energy reads may grow with
real cardinality. No NFR p95/performance or live Vietmap claim; production-size EXPLAIN/ANALYZE and
staging checks remain pending. No real provider calls were made by the local tests.

Portable validation: npm test -w @powerme/csms -- --runInBand --runTestsByPath
src/sessions/station-wait.spec.ts src/sessions/time-left.spec.ts src/driver/time-left.http.spec.ts;
run dedicated disposable DB suites test/time-left.integration.test.ts, test/driver-smart.integration.test.ts,
test/driver-discovery.integration.test.ts and test/driver-charges.integration.test.ts separately. Then
npm run typecheck -w @powerme/csms and npm run build -w @powerme/csms. Results recorded after final run.

Checkpoint: 72 smart-search integration tests, 36 discovery integration tests, 11 read-model integration tests passed; typecheck/build passed. OpenAPI 0.25.0 is the current contract; the historical checkpoint parsed 0.24.0 with 491 local references resolved. Unit arrival/road-selection regression: 4 passed. Range/HTTP tests: 26 passed. No staging p95 or NFR-RES-03 coverage measured.

Review follow-up 30/11/2026: the OpenAPI 0.24.0 reference above is historical checkpoint evidence; the current contract is 0.25.0. PR298 adds the active-driver gate on connector time-left, moves the BE-22 comment back to progress, and aligns both freshness predicates: status must be non-null, not future, and at/after online_changed_at when that boundary is known; a null boundary alone does not make it stale.

PR298 review verification (30/11/2026, Node 24.22.1): focused estimator/arrival/route/HTTP suites 52/52; conditional batch unit regressions 4/4; isolated loopback PostgreSQL time-left 16/16 (null online boundary and pre-reconnect status equivalence, active/suspended/closed/missing driver); smart discovery 81/81 (legacy target80 and no-consent ordinary-list equivalence, still-valid JWT denied for suspended/closed accounts). Backend typecheck and build passed. These are local synthetic/provider-stub checks, not staging, provider quota, calibrated forecasts or PostgreSQL16 acceptance.
