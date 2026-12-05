# WF-04 — Xử lý lỗi trụ (charge point fault, alert and remote recovery): sequence diagram + class diagram

**Date:** 24/10/2026
**Diagrams:** SD-4a, SD-4b and CD-4 (WP1 redraw v1.0, 01/11/2026), PlantUML sources in [`diagrams/report4/`](../diagrams/report4/). They replace the first draw.io drafts of 24/10.
**Iteration 1 (code + tests, FE-04):** [`ITERATION-1-WF04.md`](ITERATION-1-WF04.md).
**Status:** **DRAFT.** Built from AD-7 v1.0 and the T12 state machines (v0.2). Where AD-7 and STM-6 disagree, both are shown and the point is listed in section 6. If WP1 changes AD-7 or STM-6, those documents take precedence and these diagrams follow.

**Sources:**
`AD-7_fault_and_alert.png` (AD-7 v1.0, WP1, 05/10/2026) · STM-6 FaultEvent, STM-2 Connector, STM-3 ChargePoint, STM-1 ChargingSession (T12 v0.2, 20/10/2026) · `docs/XAC-NHAN-STATE-MACHINE-T13.md` · `docs/THIET-KE-CSDL-VAT-LY.md` §3.7 · `apps/csms/src/db/schema/ops.ts`, `stations.ts`, `enums.ts` · `docs/PACKAGE-DIAGRAM-CSMS.md` · `docs/WP2-KIEN-TRUC-TECHSTACK.md` §4.2–4.3 · `simulator/d1-hmi/hmi-actions.mjs` (`fault` / `clearfault`).

> The diagrams show the **target design**. **Iteration 1 (FE-04, 27/10/2026)** implements the OCPP-driven part: `OcppHandlers` passes every `StatusNotification` to `SessionsService` and then to `FaultService` (`apps/csms/src/stations/faults/`), and the console sends the Reset. `remote_commands` exists since migration `0001`; `fault_events.reset_command_id` was added in migration `0008`. Driver reports, tickets, hiding the connector, the 900 s signal and realtime events are not built yet — see `ITERATION-1-WF04.md` §8.

---

## 1. WF-04 description

**Precondition.** The charge point is onboarded and `in_service` (STM-3). Its connectors report OCPP statuses (STM-2). An Operator is signed in to the dashboard. A charging session may or may not be running on the affected connector.

**Trigger** (AD-7, first decision; STM-6 t1). One of three fault signals:
1. **The charge point reports a connector `Faulted`** (UC-INT-04): a `StatusNotification` with `status = Faulted` and an OCPP `errorCode` such as `GroundFailure`.
2. **A driver reports a faulty charge point from the app** (UC-CHG-05): a `fault_reports` row.
3. **The charge point is silent for 900 s** (STM-3 t4). This branch is **WF-03**; WF-04 only takes over from the point where the alert is raised.

**Flow.**
1. The platform records the signal. If a session is running on a `Faulted` connector, the session is closed with a fault reason and the energy delivered is billed (AD-1, STM-1 `active → closed`).
2. The connector is hidden from search and suggestions, and its reservations are voided (AD-4, «Should»).
3. One `fault_events` row is created with status `raised`, and the Operator is notified.
4. The Operator acknowledges the alert (UC-OPS-03), then either:
   - sends a remote reset (UC-OPS-04), or
   - decides a site visit is needed.

**Outcome.**
- If the connector works again, it is shown in search and the alert becomes `resolved`. This can happen after a reset (STM-6 t5) or on its own (STM-6 t3). "Works again" means `Available`, or a status where it already serves a driver (`Preparing`, `Charging`, …): OCPP lets a connector leave `Faulted` for any status, so a fault that clears while a driver is plugged in never passes through `Available` (Q6).
- Before a remote reset, the platform checks the other connector: OCPP `Reset` reboots the whole charge point, so a session charging there would be cut. The Operator must confirm a second time to reset anyway (Q12).
- If the reset is refused, times out, or the connector is still `Faulted`, the alert returns to `acknowledged` (STM-6 t6). The Operator then opens a maintenance ticket (UC-OPS-08, «Should») or closes the alert after the site visit (STM-6 t7).

**Invariants.**
- Every inbound frame is written to `ocpp_message_log` before any handler runs (ADR-0005).
- CSMS **mirrors** connector status. It never rejects a `StatusNotification`; an unexpected transition is flagged in `connector_status_events.unexpected_transition` (T13).
- A connector has **at most one open fault event** (`status <> 'resolved'`). A repeated `Faulted` or a second driver report is attached to the open event, not turned into a new one.
- A fault never blocks billing of energy already delivered.

---

## 2. Sequence diagram 1 — connector faults during a session, operator recovers it with a remote reset

The scenario matches the simulator test (`smoke.mjs`): connector 1 reports `GroundFailure`. Phases A–E are marked with notes, and section 5 maps each phase to state transitions and DB tables.

> **Session close.** SD-4a starts from a connector with no active session, so it does not draw phase B (section 5). When a connector faults mid-session, the Charge Point also sends `StopTransaction`, before or after `StatusNotification Faulted`. Both orders are valid and both are tested (IT-1a / IT-1b in `ITERATION-1-WF04.md`).

![SD-4a — main flow](../diagrams/report4/sequence/SD-4a/SD-4a.png)

Source: [`diagrams/report4/sequence/SD-4a/SD-4a.puml`](../diagrams/report4/sequence/SD-4a/SD-4a.puml).

---

## 3. Sequence diagram 2 — alternative paths: driver report, failed reset, site visit

![SD-4b — alternative paths](../diagrams/report4/sequence/SD-4b/SD-4b.png)

Source: [`diagrams/report4/sequence/SD-4b/SD-4b.puml`](../diagrams/report4/sequence/SD-4b/SD-4b.puml).

---

## 4. Class diagram — the `stations` fault components and the parts of `sessions` and `ocpp-gateway` they touch

The diagram shows only the attributes and methods that matter for WF-04. `<<...>>` names the owning module or the DB table. Fault tables belong to `stations` (`ops.ts` header, package diagram rule "one owner per table").

![CD-4 — class diagram](../diagrams/report4/class/CD-4/CD-4.png)

Source: [`diagrams/report4/class/CD-4/CD-4.puml`](../diagrams/report4/class/CD-4/CD-4.puml).

---

## 5. Mapping table — sequence step → AD-7 node → state transition → DB table

Diagram 1 = SD-4a, diagram 2 = SD-4b. Phase B is not drawn in SD-4a (see the note in section 2).

| Diagram / phase | Step | AD-7 node | STM-6 (fault) | STM-2 (connector) | STM-1 (session) | Tables written | UC |
|---|---|---|---|---|---|---|---|
| 1 / A | `StatusNotification Faulted` | Mark connector Faulted · Hide connector · Raise fault alert | ● → `raised` (t1) | Operational → `Faulted` (t14) | — | `ocpp_message_log`, `connector_status_events`, `connectors`, `fault_events`, `reservations` («Should», `voided`) | UC-INT-04 |
| 1 / B | Charge Point sends `StopTransaction` | Close session with fault reason and bill energy (AD-1) | — | (stays `Faulted`) | `active` → `closed` (t10) → `reconciled` (t12) | `ocpp_message_log`, `sessions` (`stop_reason`, `meter_stop_wh`, `status`) | UC-CHG-03, UC-PAY-02 |
| 1 / C | Operator acknowledges | Receive fault alert | `raised` → `acknowledged` (t2) | — | — | `fault_events` (`acknowledged_by`, `acknowledged_at`) | UC-OPS-03 |
| 1 / D | Remote reset sent | Send remote reset · Send reset command | `acknowledged` → `resetting` (t4) | — | — | `remote_commands` (not created yet), `ocpp_message_log` (outbound) | UC-OPS-04 |
| 1 / E | Charge Point reboots and reports `Available` | Restart and report status · Show connector as Available · Close alert | `resetting` → `resolved` (t5) | `Faulted` → `Available` (t15), via `Unavailable` after reboot | — | `connector_status_events`, `connectors`, `fault_events` (`resolved_at`) | UC-OPS-04, UC-INT-04 |
| 2 / F | Driver reports a fault | Record driver's fault report | ● → `raised` (t1), or linked to the open event | — | — | `fault_reports`, `fault_events` | UC-CHG-05 |
| 2 / G | Reset rejected, timed out, or the charge point reboots still `Faulted` | still faulted or offline | `resetting` → `acknowledged` (t6); a `Faulted` received after the post-reset `BootNotification` triggers it at once (`remote_commands.error` = "Trụ vẫn báo lỗi sau khởi động lại"), without waiting for the timer | stays `Faulted` (via `Unavailable` after reboot) | — | `fault_events`, `remote_commands`, `ocpp_message_log` (Boot after `responded_at`) | UC-OPS-04 |
| 2 / H | Site visit: ticket or manual close | Create maintenance ticket | stays `acknowledged` (ticket) or → `resolved` (t7) | — | — | `maintenance_tickets` («Should»), `fault_events` | UC-OPS-08 |
| 2 / I | Fault clears by itself | *(no node in AD-7)* | `raised` → `resolved` (t3) | `Faulted` → `Available` (t15) | — | `connector_status_events`, `connectors`, `fault_events` | UC-INT-04 |
| outside the diagrams | Charge Point silent 900 s | Mark charge point offline (AD-2) | ● → `raised` (t1) | — | `active` → `orphaned` (t13) — see WF-03 | `charge_points.lifecycle`, `fault_events` | NFR-OCPP-07 |

---

## 6. Open questions

| # | Question | This draft assumes | Who decides |
|---|---|---|---|
| 1 | **The four error codes in the hardware SRS** and the handling guide for each (FE-04 acceptance criterion) | `ErrorCodeGuide` is a static table keyed by OCPP `errorCode`; FE-04 filled all 16 codes with Iteration 1 hints, four flagged `pendingWp1` until the SRS handling arrives | WP1 (SRS) + Nghĩa |
| 2 | **Does the charge point always send `StopTransaction` when a connector faults mid-session?** If not, who closes the session? | The charge point sends it (phase B). If it doesn't, the session waits for the STM-1 session timeout and becomes `orphaned` (WF-03) | Trí + vendor / WP5 (simulator) |
| 3 | **Reset timeout value** for `resetting → acknowledged` (open in STM-6) | A timer per fault: `FAULT_RESET_TIMEOUT_S`, default 120 s (reboot + Boot + StatusNotification), built in FE-04. **Since the fault detail page work:** the timer only covers a charge point that stays silent or `Unavailable`; a `Faulted` after the post-reset Boot ends the wait at once (2/G) | Nghĩa |
| 4 | **Manual close in Must scope** (STM-6 t7, open point 3 of AD-7) | Allowed when tickets are out of scope (diagram 2, phase H) | Nghĩa |
| 5 | **AD-7 has no self-clearing path or explicit "acknowledge" step**, while STM-6 has t2 and t3. AD-7 also goes from a failed reset straight to the ticket, while STM-6 goes back to `acknowledged` | Follow STM-6: acknowledge is an explicit action, self-clearing is allowed, and a failed reset returns to `acknowledged` | WP1 (Ân) aligns AD-7 and STM-6 |
| 6 | **`Faulted → Unavailable`** (confirmed in T13) is missing from STM-2 v0.1, and so are `Faulted → Preparing / Charging / …` (OCPP table I1–I8). A fault must resolve whichever way the connector leaves `Faulted` | **Updated after PR #61 review:** resolve on the first working status after `Faulted` (`Available`, `Preparing`, `Charging`, `SuspendedEV`, `SuspendedEVSE`, `Finishing`, `Reserved`); `Unavailable` (reboot) does not resolve. Trigger name stays `CONNECTOR_AVAILABLE` | WP1 (STM-2 v0.3) |
| 7 | **Link between a fault and its reset command.** ~~`fault_events` has no column for it, and `remote_commands` does not exist~~ **Done:** `remote_commands` (migration `0001`) and `fault_events.reset_command_id` (migration `0008`, FE-04) | — | Trí, Nghĩa (done) |
| 8 | **New realtime events** `alert.updated` and `alert.resolved` are not in the WP2 §4.3 contract (only `alert.raised` is) | Add both to `packages/shared/src/realtime` | Trí + Nghĩa (wp1 + wp2 review) |
| 9 | **Admin endpoints** `/api/admin/faults/{id}/acknowledge`, `/close`, `/tickets` and `/api/v1/fault-reports` are not in the WP2 §4.2 table | Endpoints live in the `stations` controllers with `RolesGuard` (package diagram rule 8) | Trí + Nghĩa |
| 10 | **Which module handles `StatusNotification`.** Code: `SessionsService.onStatusNotification`. Package diagram: `stations` (BM02 F33) | Diagrams use `StationsService` (target design) | Trí |
| 11 | **Severity** values and whether some codes should disable the charge point automatically (STM-3 `disabled`) | No automatic disable; severity only orders the alert list | WP1 + Nghĩa |
| 12 | **Reset on a charge point where the other connector is charging.** OCPP `Reset` reboots the whole charge point; BR-P07 asks for communicated downtime | Refuse (409 `sessions_active`) unless the Operator confirms a second time (`force`); the forced command is recorded. A notice to the affected driver needs a WP3 app event | Nghĩa + WP3 |
| 13 | **Can the simulator show both reset outcomes (1/E and 2/G)?** Before, the D1 simulator kept every fault across a reboot, so a reset could never resolve a fault (t5 only reachable by pressing "Xoá lỗi" by hand) | **Done:** a fault set on the HMI clears on a CSMS `Reset` when it is transient (`InternalError`, `EVCommunicationError`, `PowerMeterFailure`; `CLEARS_ON_RESET` in `simulator/d1-hmi/model.mjs`) and stays otherwise; the HMI checkbox "Hết lỗi khi CSMS Reset" overrides it. After a CSMS `Reset` the simulator reports each connector `Unavailable` before its real status | Nghĩa (done) |
