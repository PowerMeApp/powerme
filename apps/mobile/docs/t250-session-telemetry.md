# T250 local evidence

Android/iOS use authenticated T249 dart:io WebSocket; conditional import keeps web/other platforms on REST. Config-derived URL, no token in URL, redirects rejected, standard TLS, bounded connect/close. Existing REST controller/progress/Stop/settlement remains authoritative. No dependency/Git publication/delegation/T253 changes.

Cursor IDs use BigInt; decoder validates order/timestamps, normalizes W/kW, handles unknown/invalid/missing SoC without zero defaults. Duplicate IDs, replay/phase filtering, split-frame joining and conflicting readings are guarded. History is bounded to 256 relevant samples; received-at freshness is 120 seconds. Network/resume uses current JWT; only 1008 triggers one fresh-JWT retry before another rejection stops recovery. Visibility/dispose/signout guard late opens/messages.

Existing session screen adds PowerMe styled collapsible power/SoC charts, missing-data gaps, VI/EN waiting/disconnected copy and three translated server reasons. Terminal/review sessions hide telemetry. Valid live REST SoC remains visible when WS lacks SoC; known WS SoC replaces only that summary, preserving voltage warnings.

Sources: docs/api/session-telemetry.md and apps/csms/src/console/telemetry.ts/spec read-only; existing mobile auth/REST/session/readout and QR/RFID tests. User supplied Apollo research and approved SDK BSD choice. Atlas inspected official SDK source https://github.com/dart-lang/sdk/blob/main/sdk/lib/_http/websocket.dart and installed SDK websocket.dart/websocket_impl.dart versus https://github.com/dart-lang/http/blob/master/pkgs/web_socket_channel/lib/adapter_web_socket_channel.dart . Moving branches; exact upstream commit unverified. SDK fits native/no-dependency scope with manual lifecycle; channel offers abstraction but adds a dependency. No upstream code copied. Direct upstream raw test URLs were unavailable; independent upstream test reading is not claimed. Flutter built-ins provide disclosure/painting/semantics.

Verification from apps/mobile, process-local TMP/TEMP E:/Project/PowerMe/.review:
- flutter test --no-pub --concurrency=1 --reporter expanded test/session_telemetry_test.dart test/session_telemetry_socket_test.dart test/session_telemetry_widget_test.dart test/driver_charge_session_widget_test.dart : 46/46 passed (21 new plus 25 existing), after preserving the original REST builder to fix one T163 regression.
- Prior related focused run: driver_charge_modes_test.dart, t146_session_widget_test.dart, charge_session_cost_readout_test.dart, charging_capability_screen_test.dart: 47/47 passed, not rerun after the builder correction. Total unique targeted cases across runs: 93.
- After terminal-state visibility restriction: 12/12 telemetry widgets passed again. Final full/English terminal-failed-without-final-meter fixture: 1/1 passed via --plain-name 'T250 app_qr full AppLanguage.english: REST SoC fallback, charts, disconnect, end'.
- flutter analyze --no-pub lib test integration_test: No issues found after final production edits; last test-only assertion then compiled/passed.
- dart compile js .dart_tool/t250_web_probe.dart -o .dart_tool/t250_web_probe.js: conditional transport entrypoint compiled. This is not a full web build.
- Scoped format and git diff --check -- apps/mobile passed before documentation append.

Tests cover all four QR modes and RFID, VI/EN and 320px/200%, reason copy, SoC fallback/replacement, disconnect/end visibility, charts, cursor/auth/replay/duplicates/disposal. Native echo/close and redirect tests use host loopback, separately from Flutter widget HTTP mocks. No full suite/build, Android/iOS device, staging/proxy or live financial/charging verification. Platform integration acceptance remains pending.

Preservation: all 35 pre-existing dirty/untracked files matched before docs append; three documentation files retain original byte prefixes and all other original hashes are unchanged.
