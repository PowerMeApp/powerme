# Arrival SoC and optional target SoC — implementation and verification

Scope: optional target SoC and real-road arrival forecasting.

## Target SoC correction — 30/11/2026

`sort=smart` accepts optional finite `soc_percent` 0..100 inclusive. Optional finite `target_soc_percent` has no default, requires current SoC and must satisfy current SoC < target <= 100; missing SoC or target <= current is invalid_search. Current SoC 80..100 without target remains valid. The erroneous uncommitted desired_energy_kwh input is retired and rejected. SoC alone ranks drive + arrival wait; an explicit target adds supported charging duration. Neither input means road_nearest. Target 80 is only an explicit user choice.

For each actual Vietmap route, battery need = nominal capacity * (target - arrival SoC) / 100; metered need = battery need / configured charge_efficiency (.85 policy assumption). est_energy_kwh is this computed metered need, never the target input. Duration = metered need / min(known vehicle max DC kW, connector kW or pillar fallback) * 60. Upper cost uses computed metered need and the canonical tariff maximum. Missing arrival/capacity means null energy/cost/duration; missing power means null duration. Target >80 is accepted, with null duration/total and taper_model_unavailable; no invented full curve. No target means null energy/cost/charge duration, with drive+wait ranking. Rank/classify unrounded. Voltage compatibility remains unknown.

Mobile shows a collapsed optional Muốn sạc tới (%) / Target battery (%) field, initially blank. Current SoC is optional 0..100. Target requires current SoC, must exceed it and be <=100; validation explains this. Display the requested target even when energy is unknown. Editing either field invalidates results; auth/vehicle/origin/request guards remain. No VinFast override control is shown. Target is forecast intent only: no provider/router/lookup/charging-form prefill, stop mode or automatic limit. All four charging modes remain independently selected and validated.

The earlier evidence below belongs to the superseded kWh-input slice; current correction evidence is recorded separately below. No runtime mutation/rebuild/install/restart, commit/push/deploy authorized.

Product requirements (current authority: [ADR-0025](../adr/0025-arrival-soc-optional-energy.md), Driver API §16 and SRS §3.7/BR-P41):

- Accept SoC 0..100 without a default target or normalization. Optional target needs SoC and must exceed it; blank target means drive+wait, chosen target includes supported charge time.
- Use actual road energy for arrival SoC; expose the nominal-capacity/rated-range conservative baseline, missing data and uncalibrated assumptions. Separate the .75 range factor, 10/5% reserve policy and .85 charging efficiency.
- Filter compatible operational candidates, preserve six-candidate routing/cache/quota/deadline/consent bounds, rank reach before known total, keep unknown distinct and exclude unreachable. No aerial road fallback.
- Forecast with known vehicle/port power limits; voltage remains unknown, missing capacity/power or unsupported near-full duration remains unknown with reasons. Preserve canonical tariff cost and independently validated charging start.
- Provide collapsed optional target, compact VI/EN results with arrival reserve and details, scoped stale-response guards, no charging confirmation prefill, and no VinFast override controls. Preserve server policy, brand, four charging modes, billing holds/stops and active-session bulk80.
- Keep dependencies/schema unchanged; align contracts/mobile docs and verify boundary, HTTP/PostgreSQL, adapter/controller/widget regressions without live provider or staging mutations.

Source comparison: evcc estimator + tests pinned b06324e15d33aceeef281890dac8b8314b557ce3. MIT; Go api/util, testify/gomock. Virtual capacity separates charging losses; reset/missing-SoC tests useful. Generic taper and zero for missing evidence unsuitable. No code copied.
GraphHopper CustomWeighting.java + CustomWeightingTest.java read from official master (test blob b6ce140b65eed793b676b710d4d7eee0a171e2f1), Apache-2.0. Java graph/runtime + JUnit dependencies unsuitable for PowerMe. Tests distinguish time from penalty, block zero-speed edges and preserve units. Adapt concepts only: eligibility before cost, unknown never zero, actual route time separate from policy. No imports/dependencies/code copy.
URLs: https://github.com/evcc-io/evcc/blob/b06324e15d33aceeef281890dac8b8314b557ce3/core/soc/estimator.go and estimator_test.go; https://github.com/graphhopper/graphhopper/blob/master/core/src/main/java/com/graphhopper/routing/weighting/custom/CustomWeighting.java and core/src/test/java/com/graphhopper/routing/weighting/custom/CustomWeightingTest.java.

Decision: nominal catalog capacity + rated range / .75 baseline, explicitly low confidence/uncalibrated, not validated usable or measured consumption. .75 applied once, no separate road factor, reserve km, traffic/accessory energy multiplier. Arrival thresholds 10/5/0 percentages, configurable policy, not Vietnam-optimal claim. Voltage unknown (no vehicle catalog voltage); no migration. Require known vehicle max for charging forecast; no progress ev_fit. Target minus arrival determines battery need; divide by .85 for metered need, then effective kW for duration. Above bulk80 duration unknown, no invented taper. Request remains valid and estimate explains unsupported duration; targets above current and <=100 validated before forecasting.

## Historical verification — superseded kWh-input slice

All commands used existing dependencies. Backend used Node 24; Flutter used the configured SDK/PubCache. PostgreSQL suites ran separately through the dedicated disposable-loopback helper. The helper selects different environment variables for driver suites and time-left; the initial mixed run skipped 11 time-left tests, then the separate run below executed all 11. One overlapping helper invocation failed to acquire its local port and was rerun after the preceding process completed; this was infrastructure setup, not a passing test.

| Check (working directory) | Exact command / cases | Result |
|---|---|---|
| Backend focused unit/HTTP (apps/csms) | `node scripts/run-jest.cjs --runInBand --runTestsByPath src/sessions/arrival-energy.spec.ts src/sessions/station-wait.spec.ts src/sessions/road-nearest.spec.ts src/sessions/smart-search.spec.ts src/sessions/time-left.spec.ts src/driver/time-left.http.spec.ts` | 64 passed |
| Driver smart HTTP/PostgreSQL (apps/csms) | `node scripts/run-jest.cjs --runInBand --runTestsByPath test/driver-smart.integration.test.ts` with isolated driver test DB | 78 passed |
| Ordinary discovery HTTP/PostgreSQL (apps/csms) | `node scripts/run-jest.cjs --runInBand --runTestsByPath test/driver-discovery.integration.test.ts` with isolated driver test DB | 36 passed |
| Active-session time-left PostgreSQL (apps/csms) | `node scripts/run-jest.cjs --runInBand --runTestsByPath test/time-left.integration.test.ts` with dedicated time-left DB | 11 passed |
| Backend typecheck/build (apps/csms) | `node ../../node_modules/typescript/bin/tsc --noEmit`; `node ../../node_modules/typescript/bin/tsc -p tsconfig.build.json` | both exit 0 |
| Flutter focused (apps/mobile) | `flutter test --no-pub test/arrival_energy_test.dart test/driver_discovery_api_test.dart test/driver_discovery_widget_test.dart test/discovery_origin_regression_test.dart test/road_nearest_test.dart test/driver_charge_start_widget_test.dart test/time_left_test.dart test/time_left_api_test.dart` | final 82 passed; supersedes earlier 80-pass run |
| Four charging modes (apps/mobile) | `flutter test --no-pub test/driver_charge_modes_test.dart` | 23 passed |
| Formatter/prefill follow-up (apps/mobile) | `flutter test --no-pub test/arrival_energy_test.dart test/road_nearest_test.dart test/driver_charge_start_widget_test.dart` | 16 passed, overlapping the focused run; not additive |
| Flutter analyzer/format | `flutter analyze --no-pub`; `dart format --output=none --set-exit-if-changed` on touched Dart files | analyzer 0 issues; 52 files checked, 0 changes |
| TypeScript formatting | `node node_modules/prettier/bin/prettier.cjs --check` on eight touched TypeScript files | passed |
| OpenAPI structure | PyYAML SafeLoader with duplicate-key rejection; resolve every local `$ref` | parsed; 491 references resolved |

Regression coverage includes actual route vs aerial distance; exact 10/5/0 boundaries; missing route/capacity/range/power; metered-vs-battery energy; near-full/capacity reasons; operational filtering, reach priority before incomplete total, connector reselection after ETA; auth/ownership, cancellation/cache/quota/timeouts; full-range SoC and optional energy validation; editing clears results; VI/EN at 320px/200%; tiny positive reserve formatting; no risky Top label; one-use prefill, manual mode edits, non-suggestion navigation and auth scope. Existing active-session time-left tests remain passing. Model/formatter tests were first run before their modules/helper existed, then passed; existing changed-policy regressions were updated rather than disabling security/provider coverage.

## Review and limits

Self-review only, honoring the sole-worker instruction. Architecture remains existing Stations layers plus Charging confirmation; no new business package. ApiApp reaches ApiSuggestionsScreen; legacy target-based SuggestionsScreen is isolated to the test harness and is not the production composition. Original source snapshots remain historical and are marked superseded where needed.

No commit, push, merge, rebase or deployment. At verification, HEAD remains 36d87ab, matching its remote branch; origin/main c66c5b7 is three commits ahead of the merge base, and this branch has one unique commit. Read-only three-way file inspection against that base (normalized evidence copies only) found driver.http.ts and API Markdown textually compatible with the account-closure additions. OpenAPI has one conflict on the pre-existing version line (branch 0.25.0 vs main 0.23.0); retain both sets of paths/schemas and select a coordinated version during future integration. No upstream additions were removed by this uncommitted change.

No live Vietmap requests/quota spending, staging DB mutation, native/device or iOS check, live charging/payment, p95/load measurement or calibrated manufacturer/usable-capacity/consumption validation. Widget fixtures do not establish native rendering or staging/NFR acceptance. Voltages remain unknown; the conservative catalog baseline and bulk boundary are policy assumptions. No full billing suite was run because billing/hold/stop code is unchanged. Machine-specific logs and merge previews remain in ignored external evidence, not this portable record.

Client/server compatibility requires the matching target-SoC contract. Do not invent a default target or silently discard user intent. Active-session time-left bulk80 remains independent. Local disposable PostgreSQL evidence is not device/staging acceptance; runtime rebuild/install/restart remains with primary after review.


## Target SoC correction — verification evidence

Sole worker, no delegation. Requested model selection (`gpt-6.1-sol`, low) was unavailable in the current session and was disclosed; no claim of switching models. Exact scoped edits preserved unrelated existing WIP. Two broad edit scripts were rejected by automatic review before execution; safer inspected/checked edits succeeded. No dependency changes or additional source adaptation.

### Backend unit checks

Node 24: `node scripts/run-jest.cjs --runInBand --runTestsByPath src/sessions/arrival-energy.spec.ts src/sessions/station-wait.spec.ts src/sessions/road-nearest.spec.ts src/sessions/smart-search.spec.ts src/sessions/time-left.spec.ts src/driver/time-left.http.spec.ts`: 64 passed after correcting the former fixed-kWh ETA expectation to computed target energy.

### Backend PostgreSQL checks

Disposable PostgreSQL helper, isolated loopback port (not the manual runtime): smart 79 passed; discovery 36 passed separately. Initial combined invocation passed all smart cases but discovery refused the reused DB through its empty-database guard; separate invocation succeeded without resetting user data. Smart coverage includes current50 + target70 on actual routes 4.5km/45km: arrival48/30, battery need19.14/34.8kWh, metered need divided by .85, different canonical upper costs. Missing SoC, target <=current and >100 are rejected; target100 is accepted with unknown taper duration; no target has no computed energy/cost. Unknown is null, never zero.

### Backend compilation checks

`node ../../node_modules/typescript/bin/tsc --noEmit` and `node ../../node_modules/typescript/bin/tsc -p tsconfig.build.json`: exit 0. Build only; running backend not restarted.

### Flutter checks

`flutter test --no-pub test/arrival_energy_test.dart test/driver_discovery_api_test.dart test/driver_discovery_widget_test.dart test/discovery_origin_regression_test.dart test/road_nearest_test.dart test/driver_charge_start_widget_test.dart test/driver_charge_modes_test.dart test/time_left_test.dart test/time_left_api_test.dart`: 103 passed. After adding stricter invalid-target and target-with-null-energy assertions, `flutter test --no-pub test/road_nearest_test.dart`: 7 passed (overlap, not additive). VI/EN at 320px/200%, collapsed blank target, stale edit clearing, form target<=current/>100 validation, target display while energy null, full-range current-only inputs, four charging modes and time-left included. Initial analyze found two unused handoff-test imports; removed them. Final analysis/format results recorded below.

### Changed paths for this correction

- Backend: `apps/csms/src/driver/driver.http.ts` (retired input removed; target parser restored), `apps/csms/src/sessions/{arrival-energy.ts,arrival-energy.spec.ts,station-search.ts,station-wait.spec.ts}`, `apps/csms/test/driver-smart.integration.test.ts`.
- Mobile target: `apps/mobile/lib/features/stations/{domain/station_discovery.dart,data/api_station_repository.dart,presentation/api_suggestions_screen.dart}`; tests `arrival_energy_test.dart`, `road_nearest_test.dart`, `driver_discovery_api_test.dart`, `driver_charge_start_widget_test.dart`.
- Handoff-only diffs removed after inspection: `apps/mobile/lib/app/router.dart`, `apps/mobile/lib/features/charging/presentation/charge_start_panel.dart`, Stations `application/{connector_lookup_controller.dart,station_discovery_controller.dart}`, `presentation/api_discovery_components.dart`. Existing `charge_start_controller.dart` WIP retained.
- Docs: API contract/OpenAPI, requirements README/SRS/brief, ADR0017/0023/0024/0025, mobile README/architecture/screens/t96-driver-api, historical MB03 discovery header, this task record, SD-1a sequence input.

No commit/push/deploy, rebuild/install or manual-runtime restart. Manual backend 3000 and DB55463 untouched. Primary owns runtime rebuild and review; native acceptance remains pending.


### Final review gates

Flutter analyze: no issues. Dart format verification: 7 correction files checked, no changes. Prettier: all 5 correction TypeScript files pass. `git diff --check`: exit 0. OpenAPI duplicate-key rejection and local reference resolution: parsed, all 491 references resolved. Separate disposable time-left PostgreSQL regression: 11 passed. No running manual process or DB was touched.

Ready for primary review and its queued runtime APK/backend refresh. This worker did not install, restart or deploy anything. No remaining code/test gate for the bounded correction.

## PR294 review follow-up — 30/11/2026

The user retained one PR (size/split exception), authorized updating branch294, and supplied primary read-only review with no concrete blocking correctness/security findings. Requested Sol6.1 low/Astra6 low selection was unavailable to this session; no model switch or subagent delegation is claimed.

Rebased onto fetched `origin/main=872d052`; only conflict was the OpenAPI version line. Retained `0.25.0`, all 38 main paths and 79 main schemas, including account closure. Applied the saved WIP without further conflicts. Root `npm run format` corrected the original CI failure in `driver-charges.integration.test.ts` (spacing only); no unrelated tracked formatting changes.

Per reviewer scope request, excluded the entire `docs/requirements` delta against origin/main, including previously committed requirements/SRS edits. Verified zero requirements diff after rebase. Full original dirty files plus binary staged/unstaged and requirements-vs-main patches are preserved externally, with 41 file SHA-256 hashes verified twice; the pre-rebase stash remains retained. Requirements approval is pending and SRS updates belong to a later separate documentation PR. This implementation record does not approve SRS scope.

### Backend/root checks after rebase

Node24, existing dependencies: root lint and typecheck pass. Root `npm test -- --runInBand` passes CSMS 1375 tests (78 suites); 1774 DB-dependent tests/82 suites skip without the general test DB. Dashboard passes 157 tests/21 files. Separate inspected disposable-loopback helper runs pass smart79, discovery36, active-session time-left11 and charging27; these overlap other coverage and are not additive. Focused arrival/wait/road-nearest/smart/time-left/HTTP/Vietmap passes92 across7 suites. No live provider calls or staging writes.

Initial root typecheck resolved `@powerme/shared` through the existing node_modules junction to an older original checkout, missing simulator_pending. A dashboard-local ignored workspace junction now resolves this checkout's shared sources. Root dependency links, original checkout and tracked lockfiles were not changed; subsequent typecheck passes. No dependency installed.

Root format:check, offline staging-evidence self-test, TC coverage tests/report and simulator production build pass. OpenAPI duplicate-key rejection/local-reference validation passes512 references, with main API additions preserved. Git diff whitespace check passes. GitHub CI/security status remains a separate pending remote gate.

### Flutter checks after rebase

Full `flutter test --no-pub`:525 passed. `flutter analyze --no-pub`:no issues. `dart format --output=none --set-exit-if-changed .`:243 files,0 changes.

First full run failed four `ui_consistency_test.dart` cases named `API suggestions and top-up presentation`:390.0/1.0 and320.0/2.0, each English and Vietnamese. They sought MetricGrid while details were collapsed and no target had been chosen. Updated the existing fixture to echo requested target and the test to explicitly enter70% and expand estimate details. Preserved all wait-history, rounded17-minute duration, raw-number exclusion, preset sizing, charging-mode input and top-up assertions. Corrected consistency group passes11; subsequent full525 pass supersedes the initial failures. No product UI changed in this follow-up.

No main merge, review comments/messages, deployment, runtime installation/restart, staging/native acceptance or live Vietmap quota use. CI, reviewer approval and scope decision remain pending; local checks do not establish production/NFR acceptance. Historical counts above remain historical, not the final post-rebase results.

Final root production build: pass (CSMS TypeScript and dashboard TypeScript/Vite). Vite reports the existing advisory chunk-size warning; build exits0. Final staged review: no secret/config/lockfile/catalog paths, no unstaged changes, no requirements delta against origin/main. Remote main and PR head verified immediately before publication.
