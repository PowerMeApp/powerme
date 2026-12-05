import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/presentation/charge_statement_card.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  for (final language in AppLanguage.values) {
    testWidgets(
      'statement retains totals without meter readings or chart ${language.name}',
      (tester) async {
        final copy = AppCopy(language);
        await tester.pumpWidget(
          MaterialApp(
            theme: powerMeTheme(),
            home: Scaffold(
              body: SingleChildScrollView(
                child: ChargeStatementCard(
                  copy: copy,
                  statement: PostedChargeStatement(
                    energyWh: 1200,
                    amountVnd: 4800,
                    earnedPoints: 4,
                    createdAt: DateTime.utc(2026, 12, 1, 3),
                    details: StatementDetails(
                      meters: [
                        (at: DateTime.utc(2026, 12), wh: 100000),
                        (at: DateTime.utc(2026, 12, 1, 3), wh: 101200),
                      ],
                    ),
                  ),
                  issue: null,
                  retry: null,
                  sessionId: '812',
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(
          find.text(copy.text('Điện năng theo thời gian', 'Energy over time')),
          findsNothing,
        );
        expect(
          find.text(copy.text('Chỉ số công tơ (kWh)', 'Meter reading (kWh)')),
          findsNothing,
        );
        expect(
          find.text(copy.text('Điện năng quyết toán', 'Settled energy')),
          findsOneWidget,
        );
        expect(find.text(copy.text('1,2 kWh', '1.2 kWh')), findsOneWidget);
        expect(find.text(copy.text('−4.800 đ', '−4,800 VND')), findsOneWidget);
        expect(find.text('812'), findsOneWidget);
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
        expect(
          find.text(
            copy.text('Xem số đo', 'View readings'),
            skipOffstage: false,
          ),
          findsNothing,
        );
        expect(find.text('100 kWh', skipOffstage: false), findsNothing);
        expect(
          find.text(copy.text('101,2 kWh', '101.2 kWh'), skipOffstage: false),
          findsNothing,
        );
        expect(tester.takeException(), isNull);
      },
    );
  }
}
