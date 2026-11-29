# MB time-left — phase 1 backend, 29/11/2026

Base: origin/main f928cce7309304426e41ed7943b0de2f1276f141. Isolated feature branch;
existing PR291 changes preserved. No commit, push, dependency installation, financial mutation,
migration or new scheduled work.

## Requirements and approach

Read outer AGENTS, repo README/CONTRIBUTING/requirements index, local RP3 rules, SRS §3.7,
BR-P32/P40, Driver API §3, OpenAPI planned route, session state diagram and relevant backend code.
User approved the extension, then clarified generic SRS DC assumptions and phase 2 authorization.
Existing data/authority: sessions received clock, meter_values + current connection epoch,
QA-18 battery report and evFit capability checks, canonical meteredProgress/tariffWindows.
Small sequential steps: pure estimator → meter evidence → read model → authenticated HTTP/progress
→ contracts and targeted regression. Shared PoolClient avoids nested pool acquisition in progress.

## Source research before feature code

Actual source and tests were read through the GitHub connector; external code was treated as data.
No external implementation or fixture was copied and neither project was installed or executed.
PowerMe-specific formulas, guards and tests were authored against existing backend contracts.

| Reference | Fit and architecture | Dependencies, security, license, maintenance and tradeoff |
|---|---|---|
| [evcc estimator.go](https://github.com/evcc-io/evcc/blob/b06324e15d33aceeef281890dac8b8314b557ce3/core/soc/estimator.go), [tests](https://github.com/evcc-io/evcc/blob/b06324e15d33aceeef281890dac8b8314b557ce3/core/soc/estimator_test.go) | Go session-local SoC/energy model, virtual capacity and generic taper; tests cover missing SoC, energy reset, duration and concurrent access. Useful comparison for missing-evidence/reset cases; no CSMS ownership, tariff or unplug prediction. | MIT ([license](https://github.com/evcc-io/evcc/blob/b06324e15d33aceeef281890dac8b8314b557ce3/LICENSE)); Go api/util, testify/gomock in tests. Maintained official project source pinned to b06324e15d33aceeef281890dac8b8314b557ce3. Importing its generic 85% efficiency/taper would introduce unvalidated assumptions and an unnecessary runtime/language boundary. No code adapted. |
| [SAP EvProfiles.ts](https://github.com/SAP/e-mobility-charging-stations-simulator/blob/252233e46bafb0b5b4de2f72590fa73a34649776/src/charging-station/meter-values/EvProfiles.ts), [tests](https://github.com/SAP/e-mobility-charging-stations-simulator/blob/252233e46bafb0b5b4de2f72590fa73a34649776/tests/charging-station/meter-values/EvProfiles.test.ts) | TypeScript supplied-profile validation, sorted piecewise-linear curves and interpolation; tests cover endpoints, malformed JSON/schema and sorting. Appropriate simulation input, not measured manufacturer curves or production charging-end evidence. | Apache-2.0 ([license](https://github.com/SAP/e-mobility-charging-stations-simulator/blob/252233e46bafb0b5b4de2f72590fa73a34649776/LICENSE)); fs/Zod and simulator utility/error modules; official maintained source pinned to 252233e46bafb0b5b4de2f72590fa73a34649776. Loading simulator profiles would add data-validation/attribution duties and could misrepresent simulation assumptions. No code or profile adapted. |

Chosen approach: use existing Nest/pg/TypeScript without dependencies. Keep telemetry checks and
money authority server-side. Sources informed comparison only; SRS generic constant-to-80 branch
is labelled uncalibrated, with an explicit bulk_soc milestone and capacity source. Full taper to
100% has no supported finite endpoint model in this slice. Missing SoC target for limit-mode
fallback is explicit soc_limit_target_unavailable; do not invent SoC targets from missing money.

## Implemented behavior and limits

GET /connectors/{id}/time-left authenticates Driver but discloses no owner/session/vehicle IDs,
limit values or raw SoC. Progress retains owner filtering and uses exactly the same read model.
Timed uses received_started_at; energy uses canonical consumed Wh and observed 5-minute power;
cost uses canonical exact metered cost + remaining budget and canonical tariffs (T134 CSMS clock
retains the start tariff; CP/offset clocks traverse future tariff windows). Missing/bounded/interpolated
cost, gaps/overlaps or horizon >24 h falls through with cost_projection_unavailable.

Power: aggregate phase NULL, current open epoch, nonreplayed, supported units, receipt/CP freshness
60 s, complete 5-minute CP span anchored to latest live receipt, cadence <=120 s. W/kW time weighting;
when power absent, monotonic Wh/kWh deltas. Invalid/reset/inverted/partial evidence is not extrapolated.
Station state freshness uses configured stationStaleAfterMs. Paused/offline/stale/Finishing/ended/ambiguous
are unknown. Live zero power suppresses non-timed forecasts; timed deadlines continue.

History: last 30 completed valid sessions on the same charge point; survivors duration>=current elapsed
only, >=3 samples; median residual center, observed min/max residual range rounded outward. Receipt clocks,
positive energy and stop evidence required; unfinished/orphaned/review excluded. Survivor conditioning and
mixed session modes introduce selection bias. quality=uncalibrated; no measured coverage claim and no
arbitrary percentage widening. NFR-RES-03 simulation comparison remains unmeasured.

Only target=charging_end may feed phase 2 wait reduction. target=bulk_soc is a milestone and must retain
brief wait/source. Charging end 0 never changes connector status or promises unplug. Finishing retains
brief 5 in phase 2. No financial mutation, timer/job or migration.

## Verification

Red→green evidence: initial estimator 13 failed/1 passed →14 passed; review regressions 4 failed→17 passed;
tariff crossing 1 failed→18 passed; SoC 1 failed→19 passed; overlapping tariff 1 failed→20 passed.
HTTP route tests: 4 failed/2 passed (route absent) →6 passed.
PostgreSQL read-model stub: 4 assertion failures →4 passed, expanded with progress/SoC/cost coverage.
Fixture/setup errors (wrong relative path, mandatory origin fields, vehicle_model_id, synthetic timestamp
drift) were corrected; these are not counted as feature red evidence.

Portable checks (Node 24, existing dependencies):

- npm test -w @powerme/csms -- --runInBand --runTestsByPath src/sessions/time-left.spec.ts src/driver/time-left.http.spec.ts — 26 tests passed.
- PostgreSQL isolated suites test/time-left.integration.test.ts + test/qa18-ev-charging-needs.integration.test.ts — 11 tests passed.
- npm run typecheck -w @powerme/csms — passed.
- npm run build -w @powerme/csms — passed.

Integration tests require a dedicated disposable loopback database and the suite-specific explicit
opt-in. The existing driver-discovery runner provisions isolated databases for its accepted suites.
Local embedded PostgreSQL 17 evidence does not prove staging PostgreSQL 16, production traffic,
phone UI, manufacturer accuracy or NFR coverage. Machine-specific runner/log details stay outside Git.

Existing charging HTTP/OCPP/PostgreSQL regression: 27 passed.
