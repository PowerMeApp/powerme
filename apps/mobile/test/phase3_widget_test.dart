import 'dart:async';
import 'package:dio/dio.dart';
import 'package:driver_app/app/composition/api_app.dart';
import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/features/charging/application/charge_start_controller.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/stations/application/connector_lookup_controller.dart';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import 'package:driver_app/features/stations/data/driver_tariff.dart';
import 'package:driver_app/features/stations/presentation/tariff_card.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show enterAccount;
import 'driver_loyalty_test.dart' show openLoyalty, tapLoyalty;
import 'scanner_platform_fake.dart';
import 'support/charge_modes_fixture.dart';
import 'support/loyalty_api_fixture.dart';
import 'support/phase3_fixture.dart';

void main() {
  testWidgets(
    'manual points refresh loads new history; history retry leaves balance visible',
    (tester) async {
      var count = 1;
      var fail = false;
      final api = loyaltyFixture(
        summary: (_) async => reply(200, loyaltySummary()),
        history: (r) async {
          if (fail) return reply(503, {'error': 'loyalty_unavailable'});
          return reply(200, {
            'items': [pointEntry('earn', count)],
            'total': 1,
            'page': 1,
            'page_size': 20,
          });
        },
      );
      await openLoyalty(tester, api);
      expect(find.text('+1 điểm'), findsOneWidget);
      count = 2;
      await tapLoyalty(tester, 'loyalty-refresh');
      expect(find.text('+2 điểm'), findsOneWidget);
      fail = true;
      await tapLoyalty(tester, 'loyalty-refresh');
      expect(find.byKey(const Key('loyalty-available')), findsOneWidget);
      expect(find.text('1.200'), findsOneWidget);
      expect(find.byKey(const Key('loyalty-history-retry')), findsOneWidget);
      fail = false;
      count = 3;
      final summaryReads = api.requests
          .where((r) => r.path == 'loyalty')
          .length;
      await tapLoyalty(tester, 'loyalty-history-retry');
      expect(find.text('+3 điểm'), findsOneWidget);
      expect(
        api.requests.where((r) => r.path == 'loyalty').length,
        summaryReads,
      );
    },
  );

  testWidgets(
    'loading and failed tariff never claim operator is unconfigured',
    (tester) async {
      const copy = AppCopy(AppLanguage.vietnamese);
      for (final (loading, failed) in [
        (true, false),
        (false, true),
        (false, false),
      ]) {
        await tester.pumpWidget(
          MaterialApp(
            theme: powerMeTheme(),
            home: Scaffold(
              body: SingleChildScrollView(
                child: TariffCard(
                  copy: copy,
                  tariff: null,
                  loading: loading,
                  failed: failed,
                  onRefresh: () {},
                ),
              ),
            ),
          ),
        );
        await tester.pump();
        expect(
          find.textContaining('Đơn vị vận hành chưa có biểu giá'),
          loading || failed ? findsNothing : findsOneWidget,
        );
      }
    },
  );

  for (final missing in [true, false]) {
    testWidgets(
      'QR null tariff prevents UI and application POST; unknown current remains honest ($missing)',
      (tester) async {
        final fixture = ChargeModesFixture()
          ..tariff = missing ? null : tariffFixture(unknownCurrent: true);
        await openPhase3Qr(tester, fixture);
        if (missing) {
          final button = tester.widget<FilledButton>(
            find.byKey(const Key('qr-submit-start')),
          );
          expect(button.onPressed, null);
          final container = ProviderScope.containerOf(
            tester.element(find.byType(MaterialApp)),
          );
          final selection = container.read(discoverySessionProvider);
          await container
              .read(chargeStartProvider.notifier)
              .start(
                selection,
                container.read(connectorLookupProvider).connector!,
                1000,
              );
          expect(
            fixture.adapter.requests.where(
              (r) => r.method == 'POST' && r.path == 'charges',
            ),
            isEmpty,
          );
        } else {
          expect(find.text('Chưa xác định giá hiện tại'), findsOneWidget);
          expect(
            tester
                .widget<FilledButton>(find.byKey(const Key('qr-submit-start')))
                .onPressed,
            isNotNull,
          );
        }
      },
    );
  }

  testWidgets(
    'refresh replaces server tariff and preserves mode/limit draft; failure blocks Start',
    (tester) async {
      final fixture = ChargeModesFixture();
      await openPhase3Qr(tester, fixture);
      await tapLoyalty(tester, 'charge-mode-cost');
      await tester.ensureVisible(find.byKey(const Key('qr-charge-limit')));
      await tester.enterText(find.byKey(const Key('qr-charge-limit')), '75000');
      await tester.pumpAndSettle();
      final container = ProviderScope.containerOf(
        tester.element(find.byType(MaterialApp)),
      );
      fixture.tariff = tariffFixture(unknownCurrent: true);
      final searches = fixture.adapter.requests
          .where((r) => r.path == 'stations')
          .length;
      await tapLoyalty(tester, 'tariff-refresh');
      expect(find.text('Chưa xác định giá hiện tại'), findsOneWidget);
      expect(container.read(chargeStartDraftProvider), (
        mode: ChargingMode.cost,
        input: '75000',
      ));
      expect(
        tester
            .widget<TextFormField>(find.byKey(const Key('qr-charge-limit')))
            .controller!
            .text,
        '75000',
      );
      final delayed = Completer<ResponseBody>();
      fixture.pendingLookup = delayed.future;
      await tapLoyalty(tester, 'tariff-refresh', settle: false);
      expect(container.read(connectorLookupProvider).busy, true);
      expect(
        tester
            .widget<FilledButton>(find.byKey(const Key('qr-submit-start')))
            .onPressed,
        null,
      );
      await container
          .read(chargeStartProvider.notifier)
          .start(
            container.read(discoverySessionProvider),
            container.read(connectorLookupProvider).connector!,
            75000,
            mode: ChargingMode.cost,
          );
      expect(
        fixture.adapter.requests.where(
          (r) => r.method == 'POST' && r.path == 'charges',
        ),
        isEmpty,
      );
      delayed.complete(
        reply(200, {
          'connector_id': '31',
          'display_code': 'PM-T96',
          'connector_no': 2,
          'site_name': 'Trạm PowerMe T96',
          'status': 'Preparing',
          'is_online': true,
          'tariff': fixture.tariff,
        }),
      );
      fixture.pendingLookup = null;
      await tester.pumpAndSettle();
      fixture.pendingLookup = Future.value(
        reply(503, {'error': 'unavailable'}),
      );
      await tapLoyalty(tester, 'tariff-refresh');
      expect(
        tester
            .widget<FilledButton>(find.byKey(const Key('qr-submit-start')))
            .onPressed,
        null,
      );
      expect(container.read(chargeStartDraftProvider).input, '75000');
      expect(
        fixture.adapter.requests.where((r) => r.path == 'stations').length,
        searches,
      );
      expect(
        fixture.adapter.requests.where(
          (r) => r.path.contains('route') || r.path.contains('places'),
        ),
        isEmpty,
      );
      fixture.pendingLookup = null;
      await tapLoyalty(tester, 'tariff-refresh');
      expect(
        tester
            .widget<FilledButton>(find.byKey(const Key('qr-submit-start')))
            .onPressed,
        isNotNull,
      );
    },
  );

  test('server 24:00 boundary is midnight ICT, independent of phone band', () {
    final tariff = driverTariff(tariffFixture())!;
    expect(tariff.refreshAt, DateTime.utc(2026, 11, 29, 17));
    expect(tariff.current!.pricePerKwhVnd, 3800);
  });
}

Future<void> openPhase3Qr(
  WidgetTester tester,
  ChargeModesFixture fixture, {
  Widget Function(Widget)? wrap,
}) async {
  final camera = ScannerPlatformFake();
  final previous = MobileScannerPlatform.instance;
  MobileScannerPlatform.instance = camera;
  addTearDown(() => MobileScannerPlatform.instance = previous);
  final app = ApiApp(
    config: ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
    httpAdapter: fixture.adapter,
  );
  await tester.pumpWidget(wrap?.call(app) ?? app);
  await tester.pumpAndSettle();
  await enterAccount(tester);
  await tapLoyalty(tester, 'nav-charging');
  camera.emit('powerme:connector:PM-T96/2');
  await tester.pumpAndSettle();
}
