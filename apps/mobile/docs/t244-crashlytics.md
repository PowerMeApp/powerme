# T244 Android Crashlytics

With T254 FCM, configured Android builds enable the native Firebase provider via
`firebaseConfigured`, including debug/profile so messaging can initialize. Native
Crashlytics collection remains gated by `crashReporting` to configured release
builds only; Dart crash hooks still skip debug, profile, web and other platforms.
The ignored `android/app/google-services.json` must match `com.example.driver_app`
and the approved project. Keep that file, generated resources, APKs and full
logcat private. Without the file, Google Services/Crashlytics app plugins and the
native Firebase provider are disabled, and Dart startup tolerates missing options,
plugin failure and its three-second timeout. Mapping upload stays disabled. No
Analytics, new authentication or runtime Crashlytics collection override is added.
FCM setup and its separate contextual permission/registration gates are documented
in [T254](t254-idle-fee-and-fcm.md).

## Boundaries

- The two entry points are `FlutterError.onError` and `PlatformDispatcher.instance.onError` on the root isolate. Only the fixed fatal categories `flutterFramework` and `dartUnhandled` reach `recordError`. No raw exception, diagnostics, original method text, user ID, custom logs, custom keys or request fields are supplied by the app.
- The sanitizer inspects at most 32,768 Dart code units of stack text and emits at most 16 frames. It retains approved static app files with numeric line and column, or a VM-format Android virtual PC with a zero absolute address. Unknown inputs fall back to a fixed category marker. FlutterFire may omit columns. Omitted frames and build IDs limit grouping and symbolication.
- This filter covers Dart reports only. Native SDK events can include native exception messages, stacks, app/session state, OS/device metadata and generated installation identifiers. Firebase Installations and Sessions are transitive SDKs. Keep sensitive values out of exceptions and review privacy disclosures before distribution. There is no guarantee that a native event contains no sensitive data. Mapping upload is disabled, so minified Java/Kotlin traces can be obfuscated. No Dart symbols are uploaded.
- The two exact R8 rules come from the release missing-class report. In Vietmap services Android 1.1.2 both callers of the synthetic constructors pass null for `AutoValue_MapboxDirections$1`. The constructors read through local slots 31 and 1, ignoring slots 32 and 2. `GsonTypeAdapterFactory` occurs only as a runtime-invisible annotation on seven factories across services Android 1.1.2 and directions models 1.0.1. The generated directions factory is present. Recheck the JARs with `javap -p -c -v` on upgrades. No package wildcard or keep-all rule.

## Reproduce on isolated test hardware

1. Use a disposable Android profile with fresh storage and the approved Firebase project. No existing app data, account, API requests or real charging hardware are needed. Use the example API and map files as in CI.
2. In a temporary, untracked Dart entrypoint, initialize Flutter bindings and await `initializeCrashReporting()`. Render an empty widget. After checking the default Firebase app and enabled collection, write a one-shot marker in the private temporary directory and invoke `FirebaseCrashlytics.instance.crash()` once. On subsequent launches skip the crash. Never add this trigger to the app.
3. Build the temporary entrypoint with `flutter build apk --release --target <temporary-file>`. Install only on the disposable device. Enable the `FirebaseCrashlytics` debug log tag there and launch. Confirm one process death, reopen, and check for report enqueue and upload completion. Inspect only filtered indicators, never share raw logcat or identifiers. Confirm the event in Firebase Console separately. A queued report alone is insufficient proof of delivery.
4. Remove the temporary source and APK, discard the test profile and rebuild the normal `lib/main.dart` entrypoint. Verify merged provider and collection flags, generated resource matches and absence of test triggers. Run `flutter test test/crash_reporting_test.dart test/driver_api_startup_test.dart` and `flutter analyze`.

## WF-01 device acceptance

Follow [SRS Table 9a](../../../docs/requirements/report3-srs.md) with authorized synthetic staging accounts and a simulator only. These are pending checks, separate from a crash probe.

| Device | Coverage | Status |
| --- | --- | --- |
| Android 7 / API 24, low-memory phone | Start with a registered vehicle, select a suggestion, scan QR, confirm incompatible or unavailable connectors are blocked and low credit offers top-up | Pending |
| Android 13 / API 33, midrange phone | Select billing mode and limit, start once, check pending → active, progress, stop, closed receipt and exactly one debit | Pending |
| Android 16 / API 36, recent phone | Interrupt connectivity during pending and resume, check unknown vs rejected and timeout, then verify settlement, points and reconciliation once | Pending |

For each device record only build, Android version, outcome and sanitized failure category. Confirm no duplicate sessions or reports, no forced success during uncertainty, and no account or location values in Dart reports.

## References

- [Flutter setup](https://firebase.google.com/docs/crashlytics/flutter/get-started), [Android Gradle setup](https://firebase.google.com/docs/crashlytics/android/get-started), [collection controls](https://firebase.google.com/docs/crashlytics/android/customize-crash-reports), [mapping](https://firebase.google.com/docs/crashlytics/android/get-deobfuscated-reports), [Android disclosure](https://firebase.google.com/docs/android/play-data-disclosure) and [crash verification](https://firebase.google.com/docs/crashlytics/flutter/test-implementation).
- Reviewed published FlutterFire BSD-3-Clause packages [firebase_core 5.3.0](https://pub.dev/packages/firebase_core/versions/5.3.0) and [firebase_crashlytics 6.2.0](https://pub.dev/packages/firebase_crashlytics/versions/6.2.0). See [core source and tests](https://github.com/firebase/flutterfire/tree/main/packages/firebase_core/firebase_core), [Crashlytics example](https://github.com/firebase/flutterfire/tree/main/packages/firebase_crashlytics/firebase_crashlytics/example), [facade](https://github.com/firebase/flutterfire/blob/main/packages/firebase_crashlytics/firebase_crashlytics/lib/src/firebase_crashlytics.dart), [frame parser](https://github.com/firebase/flutterfire/blob/main/packages/firebase_crashlytics/firebase_crashlytics/lib/src/utils.dart) and [tests](https://github.com/firebase/flutterfire/blob/main/packages/firebase_crashlytics/firebase_crashlytics/test/firebase_crashlytics_test.dart). Adapted the initialization and two-handler pattern. The standard Flutter fatal helper forwards exception text and context, so the app uses the narrower recordError API.

An isolated, non-minified x86_64 release probe on a fresh read-only Pixel_6 API 36 emulator crashed once and relaunched. Filtered logcat showed enqueue and a same-thread HTTP 200 from the crash reporting endpoint. Athena confirmed the fresh FirebaseCrashlyticsTestCrash issue in Firebase Console. No user account or WF-01 session was involved. The probe is excluded from the normal app.
