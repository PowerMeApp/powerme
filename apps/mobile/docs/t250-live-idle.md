# T250 — live idle progress and in-app notices

Mobile-only extension of the existing session screen from `origin/main`
`d73b1bad6f3237aa4f76201f055156e086f75778`. Authority: Driver API §12c,
especially lines 614–637 (T253-D/#447 plus T271-B).

## Behavior

- Nullable idle and typed notices preserve existing energy, Stop, settlement and
  statement authority. Invalid optional numbers/timestamps stay unknown;
  start-context reconstruction retains both fields.
- Countdown uses `counts_from - server_time` in waiting, otherwise
  `fee_starts_at - server_time` in grace, minus monotonic elapsed since receipt.
  Rebuilds and identical server timestamps retain the anchor. Earlier timestamps
  are rejected. Errors/background/resume before a new read hide countdown/notices.
  Zero waits for server confirmation; no local fee accrual or state transition.
- Server amount/current rate/next rate/date/cap/date are rendered as supplied.
  Minutes include grace. Provisional fees are reversible if charging resumes
  before session end; final amounts remain statement-owned.
- Waiting/grace/accruing extend five-second progress reads past physical Stop and
  energy posting. Closed gets one two-minute finalization budget, matching the
  existing RFID settlement budget; repeated closed/resume cannot renew it.
  Manual refresh remains available. None/final/unknown add no polling exception.
  Review, failed-session, account, visibility and cancellation guards remain.
- Four remote kinds use the T254 shared ledger, episode identity and legacy key
  aliases. Vehicle-paused uses its key in shared process memory. Older milestones
  are consumed silently; only the newest applicable milestone may show. If push
  already claimed the newest, the older live banner is removed. Paused appears
  only in waiting; grace alerts after fee start are suppressed. Same-identity
  corrections, including no-fee, replace text without re-alerting. #433 observes
  progress after notice claims, preserving its completion deduplication.
- Grace says “Sắp hết thời gian miễn phí”. Charging-ended gives the actual server
  deadline only while grace remains, never a fresh N-minute promise. No-fee or
  unknown applicability only reports stopped charging. Notification opt-out
  does not disable in-app REST notices.
- Platforms without native `claimNotice` reuse shared memory; this does not add
  native persistence or scheduling. No backend, tariff, dependency, native setup,
  staging, publication or deployment changes.

## Sources and tradeoffs

Read the official Dart SDK `Stopwatch` implementation in the installed SDK
(`bin/cache/dart-sdk/lib/core/stopwatch.dart`) and the public
[source](https://github.com/dart-lang/sdk/blob/main/sdk/lib/core/stopwatch.dart).
Its monotonic elapsed counter supports a receipt-relative clock. Public SDK
stopwatch test access failed; those upstream tests were not read or run.

Read the installed official Flutter checkout at
`c9a6c484230f8b5e408ec57be1ef71dee1e77020`:
[scheduler source](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/scheduler/binding.dart)
(`handleAppLifecycleStateChanged`) and
[binding tests](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/widgets/binding_test.dart)
(`handleLifecycleStateChanged callback`, paused/hidden/inactive/resumed).

Compared the existing timer callback pattern with an elapsed stopwatch: counting
callbacks drifts when scheduling pauses; a stopwatch plus render timer fits the
API formula and existing controller. The tradeoff is withholding stale countdowns
and refreshing on resume. Reusing the T254 ledger keeps deduplication centralized
without another storage package, permission or service. Both source projects use
BSD-3-Clause; no upstream code was copied/vendored, only public SDK APIs are used.
Existing third-party notices remain applicable.

## Verification and reproduction

The real ApiApp/auth/router/repository/controller/live widgets run against HTTP,
telemetry and notice-storage fixtures. No runtime mock fallback or preview
entrypoint was added. Final counts and PNG paths: [README](../README.md#t250--live-idle-progress-and-notices).

From `apps/mobile`, using the existing SDK and locked packages:

```powershell
$env:PUB_CACHE = 'E:/MobileDev/PubCache'
$env:TMP = 'E:/Project/PowerMe/.review'
$env:TEMP = 'E:/Project/PowerMe/.review'
flutter test --no-pub --concurrency=1 --reporter expanded test/t250_idle_test.dart test/t250_idle_widget_test.dart test/idle_progress_api_test.dart
flutter analyze --no-pub
flutter test --no-pub --concurrency=1 --reporter expanded --dart-define=POWERME_PREVIEW_FONTS=E:/MobileDev/Flutter/bin/cache/artifacts/material_fonts --dart-define=T250_CAPTURE_DIR=<output-directory> tool/capture_t250_idle_test.dart
```

PNGs use SDK Roboto/MaterialIcons with VI 390px/100% and 320px/200% text. They are
Flutter widget rasterizations, not Android/iOS device evidence. Native persistence,
background/terminated FCM, accessibility services, real charging/financial effects
and staging integration remain unverified.
