import 'package:driver_app/features/charging/presentation/owned_session_card.dart';
import 'package:driver_app/features/charging/data/api_owned_session_repository.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 't146_session_fixture.dart' show ownedSessionJson, ownedPageJson;
import 'package:driver_app/core/widgets/flow_page.dart';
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
        final debitLabel = copy.text('Tín dụng đã trừ', 'Credit debited');
        expect(find.text(debitLabel), findsOneWidget);
        final statementDebit = tester
            .widget<Text>(find.text(copy.text('−4.800 đ', '−4,800 VND')))
            .data!;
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
        final tariffLines = tester
            .widgetList<ValueLine>(find.byType(ValueLine))
            .toList();
        final labels = tariffLines.map((line) => line.label).toList();
        expect(
          labels.indexOf(copy.text('Thành tiền', 'Amount')),
          lessThan(labels.indexOf(copy.text('Làm tròn', 'Rounding'))),
        );
        expect(
          labels.indexOf(copy.text('Làm tròn', 'Rounding')),
          lessThan(
            labels.indexOf(
              copy.text('Trước giới hạn tín dụng', 'Before credit cap'),
            ),
          ),
        );
        expect(
          tariffLines
              .firstWhere(
                (line) =>
                    line.label ==
                    copy.text('Trước giới hạn tín dụng', 'Before credit cap'),
              )
              .value,
          copy.text('4.800 đ', '4,800 VND'),
        );
        expect(
          tariffLines
              .firstWhere(
                (line) => line.label == copy.text('Làm tròn', 'Rounding'),
              )
              .value,
          copy.text('−1 đ', '−1 VND'),
        );
        expect(
          tariffLines
              .lastWhere(
                (line) =>
                    line.label ==
                    copy.text('Tín dụng đã trừ', 'Credit debited'),
              )
              .value,
          copy.text('−4.800 đ', '−4,800 VND'),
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
        expect(
          find.text(
            copy.text('Xem số đo', 'View readings'),
            skipOffstage: false,
          ),
          findsNothing,
        );
        expect(
          find.text(
            copy.text(
              'Đầu: 100 kWh · Cuối: 101,2 kWh',
              'Start: 100 kWh · End: 101.2 kWh',
            ),
            skipOffstage: false,
          ),
          findsNothing,
        );
        final historyItem = decodeOwnedSessionPage(
          ownedPageJson([
            {
              ...ownedSessionJson(
                id: '812',
                status: 'reconciled',
                statement: true,
                amount: 4800,
                stopped: true,
              ),
              'site_name': 'PowerMe Nguyễn Văn Linh',
              'started_at': posted.details!.startedAt!.toIso8601String(),
              'stopped_at': posted.details!.stoppedAt!.toIso8601String(),
              'updated_at': posted.createdAt.toIso8601String(),
            },
          ]),
          scope: const AuthScope(principalId: '7', generation: 1),
          page: 1,
          pageSize: 20,
        ).items.single;
        expect(historyItem.id, '812');
        expect(historyItem.amountVnd, posted.amountVnd);
        expect(historyItem.startedAt, posted.details!.startedAt);
        expect(historyItem.stoppedAt, posted.details!.stoppedAt);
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
                  OwnedSessionCard(
                    item: historyItem,
                    copy: copy,
                    compact: true,
                    onProgress: () {},
                    onStatement: () {},
                  ),
                HistoryTransactionRow(
                  title: copy.text('Điều chỉnh', 'Adjustment'),
                  subtitle: compactHistoryTime(
                    posted.details!.adjustments.single.at,
                  ),
                  amount: vnd(
                    posted.details!.adjustments.single.amountVnd,
                    copy: copy,
                    signed: true,
                  ),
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
        final historyRow = tester.widget<HistoryTransactionRow>(
          find.descendant(
            of: find.byType(OwnedSessionCard).first,
            matching: find.byType(HistoryTransactionRow),
          ),
        );
        expect(historyRow.amount, '$debitLabel: $statementDebit');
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
        final receiptAmount = find.descendant(
          of: find.byType(BottomSheet),
          matching: find.text(copy.text('+200.000 đ', '+200,000 VND')),
        );
        expect(tester.widget<Text>(receiptAmount).softWrap, isFalse);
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
