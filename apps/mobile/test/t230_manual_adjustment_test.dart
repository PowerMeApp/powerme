import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/payments/domain/charging_credit.dart';
import 'package:driver_app/features/payments/application/charging_credit_controller.dart';
import 'credit_ledger_filter_test.dart' as ledger;
import 'phase1_refund_rfid_test.dart' as phase;

void main() {
  registerRefundExplanation();
  for (final language in AppLanguage.values) {
    testWidgets(
      'real ledger manual reason label and generic future reason ${language.name}',
      (tester) async {
        phase.layout(tester, 320, 2);
        final http = ledger.filterFixture(
          pages: {
            1: [
              {
                ...ledger.filterEntry(9, 'adjustment', 100),
                'adjustment_reason': 'manual',
              },
              {
                ...ledger.filterEntry(8, 'adjustment', 200),
                'adjustment_reason': 'future_reason',
              },
            ],
          },
          total: 2,
        );
        await ledger.openFilterCredit(tester, http, language: language);
        final rows = phase
            .container(tester)
            .read(creditTransactionsControllerProvider)
            .items;
        expect(rows.first.adjustmentReason, LedgerAdjustmentReason.manual);
        expect(rows.last.adjustmentReason, LedgerAdjustmentReason.other);
        expect(rows.forFilter(CreditLedgerFilter.topUps), isEmpty);
        final label = language == AppLanguage.vietnamese
            ? 'Điều chỉnh từ CSKH'
            : 'Customer support adjustment';
        await phase.visible(tester, 'credit-transaction-9');
        expect(find.text(label), findsOneWidget);
        await phase.tap(tester, 'credit-transaction-9');
        expect(
          find.descendant(
            of: find.byType(BottomSheet),
            matching: find.text(label),
          ),
          findsOneWidget,
        );
        expect(find.text('manual'), findsNothing);
        expect(find.text('future_reason'), findsNothing);
        expect(tester.takeException(), isNull);
      },
    );
  }
}

void registerRefundExplanation() {
  testWidgets('negative refund receipt explains debit back to payment source', (
    tester,
  ) async {
    phase.layout(tester, 320, 2);
    await ledger.openFilterCredit(
      tester,
      ledger.filterFixture(
        pages: {
          1: [ledger.filterEntry(9, 'refund', -100)],
        },
        total: 1,
      ),
    );
    await phase.tap(tester, 'credit-transaction-9');
    expect(
      find.text('Trừ tín dụng để hoàn về nguồn thanh toán.'),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });
}
