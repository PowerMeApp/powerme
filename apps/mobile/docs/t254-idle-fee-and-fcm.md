# T254 — itemized statements and Android FCM

Phase 1 extends the existing statement, without calculating money locally.
Energy debit and earned points retain their meaning. Optional idle fee and
server total distinguish absent legacy data, null/not charged, final zero,
positive, pending and unknown. Pending statements retain refresh and resume
recovery, account/cancellation guards and the last successful read on error.
The API includes grace time in minutes, so minutes are not shown as paid time.

## Phase 2 implementation

The Android dependency is pinned to `firebase_messaging: 17.2.0`.
`FirebasePushMessaging` subscribes to `onRegistered` before `register()` and uses
the returned FID. The existing protected Driver API adapter writes
`PUT /me/push-device` after authentication, on resume even when unchanged, and
on changed registration. Disabling notifications persists the local setting and
uses `DELETE /me/push-device`; logout relies on the server's existing revocation.
Generation, cancellation and account guards reject late work. Registration
identifiers, configuration contents and authentication data are not logged.

Android creates `charging_alerts_v1` at high importance. FID mode is enabled;
FCM auto-init is disabled. Permission uses the existing contextual local-alert
flow, rather than prompting on startup. Profile exposes the notification switch
and system settings recovery. Charging and notification surfaces explain that
idle fees still apply when notifications are blocked or not delivered.

Only the four supported kinds, valid numeric session ID and timestamped
`notice_key` are retained. Unknown extra data is ignored; a valid optional
`episode_at` supplies the primary dedup key, with `notice_key` retained as an
alias. Foreground messages and cold/warm taps require a protected owned-progress
read before exposing or opening the session. Auth changes discard stale taps;
ongoing start/stop and another live selected session retain their guards.
Notifications do not establish charging completion, settlement or fee amounts.

The shared in-memory ledger and Android private preferences bridge local #433
completion with remote completion. Every remote claim reaches native storage,
even when memory suppresses it, so primary/alias and push-completion state are
persisted. Delivery requires both memory and native claims. A local-first episode
is suppressed once, aliases remain suppressed, and the next distinct episode
can notify. MethodChannel tests check the ordered claim arguments and all four
memory/native result combinations; they do not execute Android preferences.

## Source and dependency review

Official FlutterFire source reference:
[firebase_messaging at 95010b2df1acb0f9c87c5cabb606aaa526d6a380](https://github.com/firebase/flutterfire/tree/95010b2df1acb0f9c87c5cabb606aaa526d6a380/packages/firebase_messaging/firebase_messaging),
version 17.2.0, BSD-3-Clause. Reviewed published package source and tests:
`lib/src/messaging.dart`, `test/firebase_messaging_test.dart`,
`android/build.gradle`, `LICENSE` and the platform-interface registration adapter.
The package's Git commit identity was not independently verified.

The facade and tests confirm the register/onRegistered FID contract and required
Android opt-in. This matches the existing Driver API T271 contract; deprecated
token APIs would require a different registration kind. The maintained SDK
provides message/open streams and native delivery, while existing local alerts
remain the REST-confirmed fallback. The tradeoff is Firebase's Android SDK and
transitive build dependencies. No SDK source was copied; the project-specific
adapter uses public APIs and retains upstream dependency license obligations.
The messaging addition leaves other dependency versions unchanged.

## Verification and limits

With `JAVA_HOME` configured to a compatible JDK/JBR and writable process-local
`TMP`/`TEMP`, build from `apps/mobile` in PowerShell:

```powershell
./android/gradlew.bat -p android '-Pkotlin.incremental=false' '-Pkotlin.compiler.execution.strategy=in-process' :app:assembleDebug
```

These Kotlin flags apply only to the invocation. Builds use the configured
Gradle repositories; offline builds require all transitive Android artifacts to
be cached. No repository-wide Gradle changes are needed.

Both no-config and configured debug builds passed. Firebase JSON project/package
and ignore status were checked; configuration remains ignored. The no-config
merged manifest disables Firebase's provider. Configured debug enables the
provider while Crashlytics collection remains disabled, FID mode is enabled and
FCM auto-init is disabled. Mapping upload remains disabled.

The earlier full regression passed **954/954** before the final native-ledger
test file was added. The five T254 test files on the current patch passed
**40/40**, including five MethodChannel cases. These are separate results; the
final patch did not receive another full-suite run. Analysis found no issues;
CI formatting checked 346 files with zero changes. Exact commands and build
results are in [README](../README.md#t254-phase-2--android-fcm-and-final-local-verification).

Regression/controller/API/widget coverage includes missing configuration,
register timing, resume/changed registration, opt-out, account-switch and late
results, malformed payloads, aliases/episodes, ownership, cold/warm navigation,
start/stop protection, and VI/EN at normal and narrow/large text sizes. The
native-ledger regression covers local-first persistence and the AND result.

CSMS [`scripts/send-test-push.mjs`](../../csms/scripts/send-test-push.mjs) sends
`kind: test` with `session_id: 0`. It checks notification-tray transport only;
this unsupported kind and session ID do not exercise session routing.

Real-device permission/tray behavior, background/terminated delivery, real FID
registration, backend integration, native persistence across process restart and
end-to-end fee or charging effects remain unverified. No real authentication,
CSMS or push flow was exercised. iOS/web/desktop FCM are outside this slice.
