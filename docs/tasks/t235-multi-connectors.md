# T235 — multi-connector implementation

Charge points now support 1–8 actual connectors, including mixed AC/DC models. Model creation,
onboarding, QR lookup and gateway synchronization retain existing authorization, lifecycle,
reservation and session-isolation rules. Existing two-gun hardware and spec strings remain valid.

## Source comparison (read source and tests, not installed or executed)

| Reference | Fit and architecture | Dependencies/security/license/tradeoff |
|---|---|---|
| [SAP ChargingStation](https://github.com/SAP/e-mobility-charging-stations-simulator/blob/3ab3462675c871b9ff8e29663064d124006d7f1d/src/charging-station/ChargingStation.ts), [connector tests](https://github.com/SAP/e-mobility-charging-stations-simulator/blob/3ab3462675c871b9ff8e29663064d124006d7f1d/tests/charging-station/ChargingStation-Connectors.test.ts) | TypeScript simulator iterates actual connector entries, excludes zero from physical count, and looks up transactions by connector state. Tests cover missing IDs and count 3 excluding CP0. | Active Node project using ws/Ajv and additional simulator/storage infrastructure. [Apache-2.0](https://github.com/SAP/e-mobility-charging-stations-simulator/blob/3ab3462675c871b9ff8e29663064d124006d7f1d/LICENSE). Useful behavioral pattern; station-level current type is insufficient for this mixed-gun requirement. |
| [SteVe service](https://github.com/steve-community/steve/blob/4cedbb6f35aeeb0ceeff1afe68b90b00728f5822/src/main/java/de/rwth/idsg/steve/service/ChargePointService.java), [CP0 filter](https://github.com/steve-community/steve/blob/4cedbb6f35aeeb0ceeff1afe68b90b00728f5822/src/main/java/de/rwth/idsg/steve/utils/ConnectorStatusFilter.java), [tests](https://github.com/steve-community/steve/blob/4cedbb6f35aeeb0ceeff1afe68b90b00728f5822/src/test/java/de/rwth/idsg/steve/service/ChargePointServiceConnectorStatusTest.java) | Repository-derived nonzero connector IDs; explicit station-zero filtering strategies, status filtering after strategy, tested against timestamp precedence. | Maintained Java/Spring implementation with a separate security/runtime stack. [GPL-3.0-or-later](https://github.com/steve-community/steve/blob/4cedbb6f35aeeb0ceeff1afe68b90b00728f5822/LICENSE.txt). Good semantic comparison; transplanting its framework or status masking would change PowerMe architecture/behavior. |

Decision: project-specific code following actual-row iteration and separate station-zero semantics.
No upstream code was copied. Keep PowerMe scope/auth, missing-connector checks, reservations,
RFID reader security, state machines and billing unchanged. No upstream dependency is added.

## Constant and configuration architecture

The CSMS builds NodeNext/CommonJS with rootDir=src. @powerme/shared exports src/index.ts,
and the backend Docker image copies its manifest only. MAX_CONNECTORS_PER_CP therefore lives
in apps/csms/src/stations/connector-policy.ts and is reused by BE input guards. No cross-runtime
TS import, Vite alias or new package is introduced. Frontend/simulator contract limits may mirror
it with a reference, without changing the build pipeline.

Legacy ac/dc spec strings remain supported. Mixed or non-contiguous/nonlegacy connector types
use a sanitized JSON spec in the existing field, including id/type/kind/reportsSoc/maxKw per gun.
The same parser handles server add, pending, saved restore and station creation. Type2 AC never
emits SoC/DC EV info even when the charge point globally reports SoC for DC guns. AC voltage uses
the gun rating. Default two-gun hardware is preserved.

The demo model DEMO-MIXED-4 is explicitly fictional (2 CCS2, GB/T, Type2), with matching CP/guns.
seedOnlineStation hashes the configured demo password with a fresh salt for this station;
no SQL secret or legacy-auth bypass is introduced. SQL-only fixtures intentionally have no password.

## Validation and limits

Run backend build, then node apps/csms/scripts/test-t235.mjs. It reuses the proven embedded
Postgres lifecycle helper with a new directory/random loopback port, UTF8/C locale and clean stop.
It never loads .env or uses an inherited DATABASE_URL. Logs are under apps/csms/.demo-data/t235-test-*/results.log.
Simulator tests use node --test simulator/d1-hmi/*.test.mjs simulator/d1-hmi/tru3d/connector-layout.test.mjs;
3D build uses the existing sim:tru3d:build script.

Mobile connector_lookup.dart still limits QR to 1/2. Expanding mobile QR is assigned to T230;
no end-to-end phone gun-3 support is claimed here. No staging DB, running T229 DB, deployment,
real hardware or production OCPP commands are part of these checks.

Backend checkpoint: build passed; 5 suites / 47 tests passed (T235 persistence/QR/session isolation/
authenticated demo Boot, model import/onboarding, specs and policy boundaries). Operator/Admin
contract is 0.25.0, Driver contract 0.32.0. OpenAPI path keys match the baseline exactly.

Simulator checkpoint: 85 targeted tests passed (RFID/booking regressions, mixed telemetry,
4/8 add/restart/pending activation and actual HMI DOM controls). After final visual review,
the 3D overlay repeats existing status capsules below the canvas for >2 guns; its LCD paints
all gun labels. The focused final layout/LCD suite has 9 passing tests, HMI DOM suite 4 passing.
Backend typecheck and tru3d production build passed. Four/eight-gun 2D and WebGL captures
are retained under apps/csms/.demo-data/t235-visual (local review artifacts, not source assets).

Final seed regression: 11/11 passed after adding only the new demo site to Leaf/Type2 search expectations. Final four/eight-gun WebGL captures confirm 4/8 status capsules. Temporary preview processes were stopped.

## Publish preparation after rebase

Rebased onto main 210f4b9, preserving T229's 0048 audit/mapping changes and T228 customer links.
Operator/Admin contract is 0.25.0, Driver 0.32.0; all incoming 142/46 paths and schema names remain.
Backend build/typecheck passed. Affected integration checks: 56 passed, 36 skipped (MB03 discovery
requires its own explicit database opt-in); skips are not passes. Post-rebase FE checks remain
unverified because available dependencies are Mantine 8.3.18 while main locks 9.8.2.
[Measured local OCPP frames](evidence/t235-local-ocpp.json) come from isolated gateway tests,
not physical/staging hardware, and contain only non-sensitive StatusNotification payloads.
The user approved a single-PR exception to CONTRIBUTING's 400-line limit. No push or PR yet.

The discovery suite was subsequently run alone in a fresh, explicitly named MB03 database inside
the same isolated cluster: 36/36 passed, 0 skipped. Its obsolete malformed-gun-3 case now checks
9; gun 3 remains valid and absent guns return 404. The runner overrides inherited MB03 connection
and opt-in settings. Combined post-rebase affected results: 7 suites/92 tests passed across two runs.
