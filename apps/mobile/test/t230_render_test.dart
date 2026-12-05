import 'credit_ledger_filter_test.dart' as ledger;
import 'phase1_refund_rfid_test.dart' as phase;
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/widgets/history_month_selector.dart';
import 'package:driver_app/core/widgets/history_transaction_row.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/charging/presentation/charge_statement_card.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/data/statement_details_json.dart';
import '../tool/capture_t146_sessions_test.dart' show loadFonts;

void main() {
  for (final language in AppLanguage.values) {
    for (final profile in [(390.0, 1.0), (320.0, 2.0)]) {
      testWidgets('T230 statement and month rows ${language.name} $profile', (
        tester,
      ) async {
        if (const String.fromEnvironment('POWERME_PREVIEW_FONTS').isNotEmpty) {
          await tester.runAsync(loadFonts);
        }
        await tester.binding.setSurfaceSize(Size(profile.$1, 850));
        tester.platformDispatcher.textScaleFactorTestValue = profile.$2;
        addTearDown(() async {
          tester.platformDispatcher.clearTextScaleFactorTestValue();
          await tester.binding.setSurfaceSize(null);
        });
        final copy = AppCopy(language);
        final posted = PostedChargeStatement(
          energyWh: 1200,
          amountVnd: 4800,
          earnedPoints: 4,
          createdAt: DateTime.parse('2026-12-01T03:00:00Z'),
          details: decodeStatementDetails({
            'started_at': '2026-11-30T17:00:00Z',
            'stopped_at': '2026-12-01T03:00:00Z',
            'site': {'name': 'PowerMe Nguyễn Văn Linh'},
            'gross_vnd': 4800,
            'rounding_vnd': -1,
            'credit_capped_vnd': 0,
            'segments': [
              {
                'label': 'normal',
                'from': '2026-11-30T17:00:00Z',
                'to': '2026-12-01T03:00:00Z',
                'energy_wh': 1200,
                'price_per_kwh_vnd': 4000,
                'amount_vnd': 4801,
              },
            ],
            'adjustments': [
              {
                'id': '19',
                'amount_vnd': 100,
                'created_at': '2026-12-01T04:00:00Z',
              },
            ],
            'meter_values': [
              {'at': '2026-11-30T17:00:00Z', 'wh': 100000},
              {'at': '2026-12-01T02:00:00Z', 'wh': 100800},
              {'at': '2026-12-01T03:00:00Z', 'wh': 101200},
            ],
          }),
        );
        final boundary = GlobalKey();
        Widget host(Widget child) => MaterialApp(
          theme: powerMeTheme(),
          home: Scaffold(
            body: RepaintBoundary(
              key: boundary,
              child: SingleChildScrollView(
                key: ValueKey(child.runtimeType),
                padding: const EdgeInsets.all(20),
                child: child,
              ),
            ),
          ),
        );
        await tester.pumpWidget(
          host(
            ChargeStatementCard(
              copy: copy,
              statement: posted,
              issue: null,
              retry: null,
              sessionId: '812',
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        await capture(
          tester,
          boundary,
          'statement-${language.name}-${profile.$1.toInt()}',
        );
        await tester.scrollUntilVisible(
          find.text(copy.text('Chi tiết giá điện', 'Tariff breakdown')),
          300,
        );
        await tester.tap(
          find.text(copy.text('Chi tiết giá điện', 'Tariff breakdown')),
        );
        await tester.pumpAndSettle();
        await Scrollable.ensureVisible(
          tester.element(
            find.text(copy.text('Chi tiết giá điện', 'Tariff breakdown')),
          ),
          alignment: .05,
        );
        await tester.pumpAndSettle();
        await capture(
          tester,
          boundary,
          'tariff-expanded-${language.name}-${profile.$1.toInt()}',
        );
        await tester.scrollUntilVisible(
          find.text(copy.text('Làm tròn', 'Rounding')),
          200,
        );
        await Scrollable.ensureVisible(
          tester.element(find.text(copy.text('Làm tròn', 'Rounding'))),
          alignment: .05,
        );
        await tester.pumpAndSettle();
        expect(
          find.text(copy.text('Làm tròn', 'Rounding')).hitTestable(),
          findsOneWidget,
        );
        await capture(
          tester,
          boundary,
          'tariff-${language.name}-${profile.$1.toInt()}',
        );
        expect(tester.takeException(), isNull);
        await tester.scrollUntilVisible(
          find.text(copy.text('Điện năng theo thời gian', 'Energy over time')),
          400,
        );
        await tester.pumpAndSettle();
        expect(
          find.text(copy.text('100 kWh / 101,2 kWh', '100 kWh / 101.2 kWh')),
          findsOneWidget,
        );
        await capture(
          tester,
          boundary,
          'chart-${language.name}-${profile.$1.toInt()}',
        );
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(
          host(
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                HistoryMonthSelector(
                  value: null,
                  copy: copy,
                  onChanged: (_) {},
                ),
                HistoryMonthHeading(at: DateTime.utc(2026, 12), copy: copy),
                for (var i = 0; i < 3; i++)
                  HistoryTransactionRow(
                    title: 'PowerMe Nguyễn Văn Linh',
                    subtitle:
                        '10:00 - 01/12 · ${copy.text('Đã quyết toán', 'Settled')} · 1,2 kWh',
                    amount: '4.799 ₫',
                    icon: Icons.ev_station_outlined,
                    onTap: () {},
                  ),
                HistoryMonthHeading(at: DateTime.utc(2026, 11), copy: copy),
                HistoryTransactionRow(
                  title: copy.text('Điều chỉnh', 'Adjustment'),
                  subtitle: '09:00 - 30/11',
                  amount: '+100 ₫',
                  incoming: true,
                  icon: Icons.tune,
                  onTap: () {},
                ),
              ],
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        await capture(
          tester,
          boundary,
          'history-${language.name}-${profile.$1.toInt()}',
        );
        await tester.pumpWidget(const SizedBox());
        tester.view.viewPadding = const FakeViewPadding(bottom: 24);
        tester.view.padding = const FakeViewPadding(bottom: 24);
        addTearDown(tester.view.resetViewPadding);
        addTearDown(tester.view.resetPadding);
        final receiptBoundary = GlobalKey();
        await ledger.openFilterCredit(
          tester,
          ledger.filterFixture(),
          language: language,
          boundaryKey: receiptBoundary,
        );
        await phase.tap(tester, 'credit-transaction-9');
        final topUp = find.text(
          copy.text('Xem chi tiết nạp', 'View top-up details'),
        );
        await tester.ensureVisible(topUp);
        await tester.pumpAndSettle();
        expect(
          tester.getBottomLeft(topUp).dy,
          lessThanOrEqualTo(850 - 24 / tester.view.devicePixelRatio),
        );
        expect(tester.takeException(), isNull);
        await capture(
          tester,
          receiptBoundary,
          'receipt-${language.name}-${profile.$1.toInt()}',
        );
      });
    }
  }
}

Future<void> capture(WidgetTester tester, GlobalKey key, String name) async {
  const directory = String.fromEnvironment('T230_CAPTURE');
  if (directory.isEmpty) return;
  await tester.runAsync(() async {
    final image =
        await (key.currentContext!.findRenderObject()! as RenderRepaintBoundary)
            .toImage(pixelRatio: 1);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    await Directory(directory).create(recursive: true);
    await File(
      '$directory/$name.png',
    ).writeAsBytes(bytes!.buffer.asUint8List());
    image.dispose();
  });
}
