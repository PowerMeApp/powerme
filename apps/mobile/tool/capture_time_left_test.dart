import 'package:driver_app/core/widgets/app_page.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../test/scanner_platform_fake.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/widgets/charging_estimate_readout.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../test/driver_api_fixture.dart';
import '../test/driver_discovery_fixture.dart' as discovery;
import '../test/phase1_refund_rfid_test.dart' as phase;
import '../test/t146_session_fixture.dart';
import '../test/time_left_api_test.dart' show estimatedStation;
import '../test/time_left_test.dart' show timeLeftJson, arrivalJson;
import 'capture_phase2_test.dart' show capture;
import 'capture_t146_sessions_test.dart' show loadFonts;

void main() {
  const output = String.fromEnvironment('POWERME_TIME_LEFT_CAPTURE');
  for (final language in AppLanguage.values) {
    for (final width in [320.0, 390.0]) {
      for (final scale in [1.0, 2.0]) {
        testWidgets('time-left capture $language $width $scale', (
          tester,
        ) async {
          expect(output, isNotEmpty);
          await tester.runAsync(loadFonts);
          phase.layout(tester, width, scale);
          final station = estimatedStation(
            estimate: timeLeftJson(kind: 'soc_curve', target: 'bulk_soc'),
            wait: {...arrivalJson(), 'min_minutes': 30, 'max_minutes': 30},
          );
          final http = DriverApiFixture(
            (r) async => switch (r.path) {
              'auth/login' => reply(200, tokens(accessA)),
              'me' => reply(
                200,
                account(id: '7', vehicles: [discovery.leafVehicle()]),
              ),
              'stations' => reply(
                200,
                discovery.page(
                  [station],
                  pageSize: r.queryParameters['sort'] == 'smart' ? 3 : 20,
                  rangeKm: r.queryParameters['sort'] == 'smart' ? 18.5 : null,
                  rankingSource: 'brief',
                ),
              ),
              'places/resolve' => reply(200, {
                'value': {
                  'ref_id': 'auto:fixture',
                  'display': 'Điểm đi',
                  'latitude': 10.77,
                  'longitude': 106.66,
                },
              }),
              'sessions' => reply(
                200,
                ownedPageJson([ownedSessionJson(origin: 'app_qr')]),
              ),
              'sessions/78/progress' => reply(200, {
                ...externalProgress(origin: 'app_qr'),
                'time_left': timeLeftJson(),
              }),
              _ => throw StateError('Unexpected capture request ${r.path}'),
            },
          );
          final camera = ScannerPlatformFake();
          final oldCamera = MobileScannerPlatform.instance;
          MobileScannerPlatform.instance = camera;
          addTearDown(() => MobileScannerPlatform.instance = oldCamera);
          final boundary = GlobalKey();
          await phase.signIn(tester, http, language, boundaryKey: boundary);
          await tester.runAsync(() async {
            for (final asset in [
              'powerme-master-icon.png',
              'powerme-wordmark.png',
              'powerme-master-lockup.png',
              'powerme-secondary-icon.png',
            ]) {
              await precacheImage(
                AssetImage('assets/brand/$asset'),
                boundary.currentContext!,
              );
            }
          });
          final prefix =
              '$output/${language.name}-${width.toInt()}-${scale.toInt()}x';
          await reveal(tester, find.byType(TimeLeftReadout));
          await capture(tester, boundary, '$prefix-list.png');
          await expand(tester, find.byType(TimeLeftReadout));
          await capture(tester, boundary, '$prefix-list-expanded.png');
          await tap(tester, 'station-result-31');
          await reveal(tester, find.byType(TimeLeftReadout));
          await capture(tester, boundary, '$prefix-detail.png');
          await expand(tester, find.byType(TimeLeftReadout));
          await capture(tester, boundary, '$prefix-detail-expanded.png');
          final container = phase.container(tester);
          final originUpdate = container
              .read(discoveryContextProvider.notifier)
              .selectAddress(
                const AddressCandidate('auto:fixture', 'Điểm đi'),
                consentToVietmap: true,
                shareOriginWithPowerMe: true,
              );
          await tester.pumpAndSettle();
          await originUpdate;
          container.read(routerProvider).go('/suggestions');
          await tester.pumpAndSettle();
          await reveal(tester, find.byKey(const Key('suggestion-soc')));
          await tester.enterText(find.byKey(const Key('suggestion-soc')), '15');
          FocusManager.instance.primaryFocus?.unfocus();
          tester.testTextInput.hide();
          await tester.pumpAndSettle();
          await tap(tester, 'submit-smart-search');
          await reveal(tester, find.byType(ArrivalWaitReadout));
          await capture(tester, boundary, '$prefix-suggestion.png');
          await expand(tester, find.byType(ArrivalWaitReadout));
          await capture(tester, boundary, '$prefix-suggestion-expanded.png');
          container.read(routerProvider).go('/scan');
          await tester.pumpAndSettle();
          await reveal(tester, find.byType(TimeLeftReadout));
          await capture(tester, boundary, '$prefix-progress.png');
          await expand(tester, find.byType(TimeLeftReadout));
          await capture(tester, boundary, '$prefix-progress-expanded.png');
          expect(
            http.requests.where((r) => r.path.endsWith('/time-left')),
            isEmpty,
          );
          expect(
            http.requests.where(
              (r) => r.method != 'GET' && r.path != 'auth/login',
            ),
            isEmpty,
          );
          expect(tester.takeException(), isNull);
          await tester.pumpWidget(const SizedBox());
        });
      }
    }
  }
}

Future<void> reveal(WidgetTester tester, Finder target) async {
  final page = find
      .descendant(of: find.byType(AppPage), matching: find.byType(Scrollable))
      .first;
  if (target.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      target,
      220,
      scrollable: page,
      maxScrolls: 80,
    );
  }
  await Scrollable.ensureVisible(tester.element(target), alignment: .25);
  await tester.pumpAndSettle();
}

Future<void> tap(WidgetTester tester, String key) async {
  final target = find.byKey(Key(key));
  await reveal(tester, target);
  expect(target.hitTestable(), findsOneWidget);
  expect(tester.getSize(target).height, greaterThanOrEqualTo(48));
  await tester.tap(target);
  await tester.pumpAndSettle();
}

Future<void> expand(WidgetTester tester, Finder readout) async {
  final toggle = find.descendant(
    of: readout,
    matching: find.byKey(const Key('estimate-disclosure-toggle')),
  );
  await reveal(tester, toggle);
  expect(toggle.hitTestable(), findsOneWidget);
  expect(tester.getSize(toggle).height, greaterThanOrEqualTo(48));
  await tester.tap(toggle);
  await tester.pumpAndSettle();
}
