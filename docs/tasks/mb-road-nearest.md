# Road-nearest suggestions without SoC

## Scope and selection contract

Authorized local extension on the existing time-left branch. Fresh origin/main comparison was 0/0; all time-left WIP is retained. No commit, push, PR, deployment, dependency change or live provider call.

Explicit sort=smart without soc_percent selects selection_mode=road_nearest; SoC >=80 entered in Flutter is still normalized to omitted SoC with an already-at-goal label. Supplied valid SoC retains selection_mode=smart and the existing reach/drive+wait+charge ordering, connector reselection, tariffs and brief fallback.

Nearest candidate policy: apply existing ownership, compatibility, operator/lifecycle, VinFast, fault visibility, text/status and explicit radius filters. Keep stations with coordinates and at least one online fresh Available/In use/Freeing soon connector. Select at most six by straight-line distance then numeric site ID in SQL, independently of requested page. No SoC-derived radius is invented: without explicit radius this shortlist can come from the full matching database, not a defined geographic area. This heuristic does not guarantee the three globally closest road destinations.

After releasing the transaction, reuse Vietmap Route v4 summaries for that whole shortlist. Only a complete successful batch is ranked: road distance, duration, numeric ID. Default page size is three for this explicit no-SoC mode; Flutter requests three. Pagination follows routing; total is the routed shortlist size (at most six), not the full DB match count. Explicit page_size remains supported. Road metrics live only in road_estimate; straight-line distance_m is never relabelled as road distance. No battery-dependent reach, wait/charge/cost/total is invented.

Metadata: selection_mode=road_nearest, candidate_policy=nearest_six_by_straight_line; ranking_source=vietmap_route on complete success. Missing origin/consent or empty candidates yields no list and no_location/location_consent_required/no_candidates. Partial/no-route/network/timeout/quota failure yields ranking_source=unavailable, nearest_unavailable_reason=provider_unavailable, items=[],total=0; no brief/Haversine nearest fallback. smart_unavailable_reason=no_soc describes only the unavailable charging estimate, even when road selection succeeds.

Existing RoadDiscovery/ProviderCache remains unchanged: <=6 routes, concurrency two, four-second caller deadline, two-minute per-driver memory cache/coalescing, ranking miss reservations 24 of 30 per driver and 108 of 120 global, ranking active limit three of four. Interactive operations retain their reserved capacity. Cancellation abandons the caller without aborting shared cache work for others. Actual provider quota remains independent.

## Flutter and privacy

Blank battery accepts explicit submit with roadDisclosure only after an origin has been explicitly selected/shared; no auto GPS/address/coordinate/provider request. Request omits soc_percent but sends location_consent=true after that submit. Entered battery uses the same consent flow. Clear/change of origin, vehicle, override or auth still invalidates the request scope.

Only road_nearest plus vietmap_route provenance yields the short Nearby by road heading. A collapsed How stations are selected arrow explains the examined six-candidate group and lack of a global closest guarantee. Already-at-goal remains labelled. Older server responses without selection_mode retain a plain compatible-list label and unconfirmed road order/retry; they never become road-nearest. Provider/location/consent failures get specific wording and retry, rather than generic no-stations copy. Road distance/ETA is decoded from road_estimate; time-left disclosure UI and all SoC ranking math remain server-owned.

## Research and choice

Actual official source and tests read at [Mapbox SDK commit 468c28729a8835611933bafc750154667d36a6dc](https://github.com/mapbox/mapbox-sdk-js/tree/468c28729a8835611933bafc750154667d36a6dc): [Directions service](https://github.com/mapbox/mapbox-sdk-js/blob/468c28729a8835611933bafc750154667d36a6dc/services/directions.js), [tests](https://github.com/mapbox/mapbox-sdk-js/blob/468c28729a8835611933bafc750154667d36a6dc/services/__tests__/directions.test.js), [BSD-2-Clause license](https://github.com/mapbox/mapbox-sdk-js/blob/468c28729a8835611933bafc750154667d36a6dc/LICENSE).

The official service validates explicit coordinates and driving profile, requests separate distance/duration annotations and omits absent options; tests inspect those request properties with a mocked client. Useful request-validation comparison, not a global station selector or evidence for Vietmap units/quota. Its internal service factory/validator/client dependencies and Mapbox protocol would add an unnecessary provider/dependency surface. The pinned source is reviewable; no claim of future upstream maintenance or release compatibility. Existing PowerMe VietmapAdapter source/tests already validate Route v4 response distance/time, supported coordinates, timeout, response size and sanitized errors; RoadDiscovery/cache own privacy, cancellation and budget. Chosen: reuse that verified adapter and project-specific bounded ranking; no external source copied, imported, installed or executed. evcc/SAP estimator research is unrelated to routing and was not used as routing evidence.

## Changed files and verification

Backend: station-search.ts and driver.http.ts; new road-nearest.spec.ts; extended driver-smart.integration.test.ts. Flutter: station_discovery.dart, api_station_repository.dart, api_suggestions_screen.dart; road_nearest_test.dart and updated discovery widget expectations. Canonical mobile README/screens/architecture, SRS/requirements index, API/OpenAPI and ADR-0024 document the extension.

Targeted evidence (existing dependencies; fixture provider only):

- Backend unit/adapter/time-left regression: **66 passed** across road-nearest, station-wait, time-left, time-left HTTP and Vietmap suites. Covers six-before-pagination, real-road vs straight-line order, distance/duration/numeric-ID ties, partial failure, consent/origin gates and caller cancellation/shared-cache reuse.
- Dedicated disposable embedded PostgreSQL: smart-search **80 passed**, ordinary discovery **36 passed**. Includes no-SoC default page three, six-route bound, page/cache stability, explicit missing prerequisites, partial/no-route/timeout/429/deadline failure, 24-call ranking budget and retained interactive capacity; existing SoC reach/total ranking remains in the suite.
- Backend **typecheck and build passed**.
- Flutter selected discovery/origin/road-nearest/time-left regression: **71 passed**. Includes blank/at-goal vs supplied SoC, explicit consented submit, no unexpected POST, old-server provenance and provider retry; short collapsed policy and English 320px/200% wrapping are checked.
- Flutter **analyze clean**; format **242 files, zero changes**.

Initial new contract checks failed for absent metadata/types; fixture/setup issues are not feature-red evidence. No full-suite rerun is claimed for this extension. Earlier time-left full-suite/capture results remain historical evidence for that slice, not new routing coverage.

Remaining limits: no live Vietmap/staging/native journey or quota acceptance, no measured p95/NFR accuracy coverage and no global road-nearest proof outside the bounded candidates. Earlier time-left calibration and canonical cost-batch limitations remain. Dedicated embedded PostgreSQL fixture results do not establish production PostgreSQL/cardinality performance.
