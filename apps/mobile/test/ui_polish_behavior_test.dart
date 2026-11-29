import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/app/driver_tab_bar.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/stations/domain/station_tariff.dart';
import 'package:driver_app/features/stations/presentation/tariff_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'phase1_refund_rfid_test.dart' as phase;

void main() {
  testWidgets('tariff defaults collapsed with warnings outside disclosure', (
    tester,
  ) async {
    var reads = 0;
    const period = TariffPeriod(
      band: TariffBand.normal,
      timeStart: '00:00',
      timeEnd: '24:00',
      pricePerKwhVnd: 3800,
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: powerMeTheme(),
        home: Scaffold(
          body: SingleChildScrollView(
            child: TariffCard(
              copy: const AppCopy(AppLanguage.vietnamese),
              tariff: const StationTariff(
                currency: 'VND',
                unit: 'kWh',
                timezone: 'Asia/Ho_Chi_Minh',
                effectiveDate: '2026-11-29',
                current: period,
                maxPricePerKwhVnd: 5500,
                periods: [period, period],
              ),
              onRefresh: () => reads++,
            ),
          ),
        ),
      ),
    );
    expect(find.textContaining('Giữ tạm theo giá cao nhất'), findsOneWidget);
    expect(find.textContaining('Giá do đơn vị vận hành'), findsOneWidget);
    expect(find.text('00:00–24:00 · Bình thường'), findsNothing);
    await tester.tap(find.text('Tất cả khung giờ'));
    await tester.pumpAndSettle();
    expect(find.text('00:00–24:00 · Bình thường'), findsNWidgets(2));
    await tester.tap(find.text('Tất cả khung giờ'));
    await tester.pumpAndSettle();
    expect(find.text('00:00–24:00 · Bình thường'), findsNothing);
    expect(reads, 0);
  });
  for (final language in AppLanguage.values) {
    for (final width in [320.0, 390.0]) {
      for (final scale in [1.0, 2.0]) {
        testWidgets('all destinations fit $language/$width/$scale', (
          tester,
        ) async {
          await tester.binding.setSurfaceSize(Size(width, 844));
          addTearDown(() => tester.binding.setSurfaceSize(null));
          final tapped = <DriverTab>[];
          await tester.pumpWidget(
            MaterialApp(
              theme: powerMeTheme(),
              home: MediaQuery(
                data: MediaQueryData(
                  size: Size(width, 844),
                  textScaler: TextScaler.linear(scale),
                ),
                child: Scaffold(
                  bottomNavigationBar: DriverTabBar(
                    copy: AppCopy(language),
                    selected: DriverTab.account,
                    hasSession: false,
                    onSelect: tapped.add,
                  ),
                ),
              ),
            ),
          );
          if (scale == 2) {
            expect(find.byKey(const Key('nav-selected-label')), findsOneWidget);
          }
          Rect? previous;
          for (final tab in DriverTab.values) {
            final finder = find.byKey(Key(tab.key));
            final rect = tester.getRect(finder);
            expect(rect.width, greaterThanOrEqualTo(48));
            expect(rect.height, greaterThanOrEqualTo(48));
            if (previous != null) {
              expect(previous.right, lessThanOrEqualTo(rect.left));
            }
            previous = rect;
            await tester.tap(finder);
          }
          expect(tapped, DriverTab.values);
          expect(tester.takeException(), isNull);
        });
      }
    }
  }
  testWidgets('one logout entry opens two cancellable options', (tester) async {
    phase.layout(tester, 390, 1);
    final api = phase.fixture(
      (r) async => throw StateError('No logout allowed'),
    );
    await phase.signIn(tester, api, AppLanguage.vietnamese);
    await phase.tap(tester, 'nav-account');
    expect(find.byKey(const Key('logout-all')), findsNothing);
    await phase.tap(tester, 'logout');
    expect(find.byKey(const Key('logout-device-option')), findsOneWidget);
    expect(find.byKey(const Key('logout-all-option')), findsOneWidget);
    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();
    expect(api.requests.where((r) => r.path.contains('logout')), isEmpty);
  });
  for (final malformed in [false, true]) {
    testWidgets(
      'initial profile GET has read-specific copy malformed=$malformed',
      (tester) async {
        phase.layout(tester, 390, 1);
        final api = phase.fixture(
          (r) async => malformed
              ? reply(200, {'full_name': 12})
              : reply(503, {'error': 'unavailable'}),
        );
        await phase.signIn(tester, api, AppLanguage.vietnamese);
        await phase.tap(tester, 'nav-account');
        await phase.tap(tester, 'edit-profile');
        expect(
          find.textContaining(
            malformed ? 'Dữ liệu hồ sơ không hợp lệ' : 'Chưa tải được hồ sơ',
          ),
          findsOneWidget,
        );
        expect(find.textContaining('Chưa xác nhận lưu'), findsNothing);
        final container = phase.container(tester);
        expect(container.read(profileControllerProvider).failure, isNull);
        container.read(routerProvider).pop();
        await tester.pumpAndSettle();
        expect(find.textContaining('Chưa tải được hồ sơ'), findsNothing);
        expect(find.textContaining('Dữ liệu hồ sơ không hợp lệ'), findsNothing);
        expect(container.read(profileControllerProvider).canChange, isTrue);
      },
    );
  }
}
