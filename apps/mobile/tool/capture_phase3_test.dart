import 'dart:io';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../test/driver_api_fixture.dart';
import '../test/driver_discovery_fixture.dart' as discovery;
import '../test/phase1_refund_rfid_test.dart' as phase;
import '../test/scanner_platform_fake.dart';
import '../test/support/phase3_fixture.dart';
import 'capture_phase2_test.dart' show capture;

void main() {
  const output = String.fromEnvironment('POWERME_PHASE3_CAPTURE');
  const fonts = String.fromEnvironment('POWERME_PREVIEW_FONTS');
  for (final (language, width, scale) in [
    (AppLanguage.vietnamese, 390.0, 1.0),
    (AppLanguage.english, 320.0, 2.0),
  ]) {
    testWidgets('Phase 3 bounded render ${language.name}', (tester) async {
      expect(output, isNotEmpty);
      expect(fonts, isNotEmpty);
      await tester.runAsync(() async {
        for (final family in ['Roboto', 'Ahem']) {
          final loader = FontLoader(family);
          for (final weight in ['regular', 'medium', 'bold']) {
            loader.addFont(
              File(
                '$fonts/roboto-$weight.ttf',
              ).readAsBytes().then(ByteData.sublistView),
            );
          }
          await loader.load();
        }
        await (FontLoader('MaterialIcons')..addFont(
              File(
                '$fonts/materialicons-regular.otf',
              ).readAsBytes().then(ByteData.sublistView),
            ))
            .load();
      });
      phase.layout(tester, width, scale);
      final camera = ScannerPlatformFake();
      final previous = MobileScannerPlatform.instance;
      MobileScannerPlatform.instance = camera;
      addTearDown(() => MobileScannerPlatform.instance = previous);
      final api = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(vehicles: [discovery.leafVehicle()])),
          'stations' => reply(
            200,
            discovery.page([discovery.station('31', 'Trạm PowerMe')]),
          ),
          'sessions' => emptyActiveSessions(r),
          'loyalty' => reply(200, loyaltySummary()),
          'loyalty/transactions' => reply(
            200,
            discovery.page([
              pointEntry('earn', 600, id: 5),
              pointEntry('redeem', -500, id: 4),
              pointEntry('restore', 500, id: 3),
              pointEntry('expire', -100, id: 2),
              pointEntry('adjust', 0),
            ]),
          ),
          'connectors/by-code/TRU-11/1' => reply(200, {
            'connector_id': discovery.firstConnector,
            'display_code': 'TRU-11',
            'connector_no': 1,
            'site_name': 'Trạm PowerMe',
            'status': 'Available',
            'is_online': true,
            'tariff': tariffFixture(),
          }),
          _ => throw StateError('Unexpected capture request ${r.path}'),
        },
      );
      final key = GlobalKey();
      await phase.signIn(tester, api, language, boundaryKey: key);
      await tester.runAsync(() async {
        for (final asset in [
          'powerme-master-icon.png',
          'powerme-wordmark.png',
          'powerme-master-lockup.png',
          'powerme-secondary-icon.png',
        ]) {
          await precacheImage(
            AssetImage('assets/brand/$asset'),
            key.currentContext!,
          );
        }
      });
      final container = phase.container(tester);
      container.read(routerProvider).go('/loyalty');
      await tester.pumpAndSettle();
      final prefix = '$output/${width.toInt()}';
      await capture(tester, key, '$prefix-loyalty.png');
      final history = find.text(
        language == AppLanguage.english ? 'Points history' : 'Lịch sử điểm',
      );
      await tester.scrollUntilVisible(
        history,
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.ensureVisible(history);
      await tester.pumpAndSettle();
      await capture(tester, key, '$prefix-history.png');
      container.read(routerProvider).go('/discover');
      await tester.pumpAndSettle();
      await phase.tap(tester, 'station-result-31');
      await phase.visible(tester, 'tariff-current');
      await capture(tester, key, '$prefix-station-tariff.png');
      await phase.tap(tester, 'station-scan-qr');
      camera.emit('TRU-11/1');
      await tester.pumpAndSettle();
      await phase.tap(tester, 'charge-mode-cost');
      await phase.visible(tester, 'qr-charge-limit');
      await tester.enterText(find.byKey(const Key('qr-charge-limit')), '75000');
      await tester.pumpAndSettle();
      await phase.visible(tester, 'qr-submit-start');
      expect(
        tester.getSize(find.byKey(const Key('qr-submit-start'))).height,
        greaterThanOrEqualTo(48),
      );
      expect(
        find.byKey(const Key('qr-submit-start')).hitTestable(),
        findsOneWidget,
      );
      await capture(tester, key, '$prefix-qr-draft.png');
      expect(
        api.requests.where((r) => r.method == 'POST' && r.path == 'charges'),
        isEmpty,
      );
      expect(
        api.requests.where(
          (r) => r.path.contains('places') || r.path.endsWith('/route'),
        ),
        isEmpty,
      );
      expect(tester.takeException(), isNull);
    });
  }
}
