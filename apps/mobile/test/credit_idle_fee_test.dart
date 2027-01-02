// T253: dòng sổ ví `idle_fee` (phí chiếm chỗ) và loại chưa biết không được làm hỏng màn sổ ví.
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/payments/application/charging_credit_controller.dart';
import 'package:driver_app/features/payments/domain/charging_credit.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'account_closure_api_test.dart' show preview;
import 'account_closure_widget_test.dart' as closure;
import 'credit_ledger_filter_test.dart' as ledger;
import 'driver_api_fixture.dart';
import 'phase1_refund_rfid_test.dart' as phase;

List<Map<String, Object?>> idleRows() => [
  {...ledger.filterEntry(3, 'idle_fee', -15000), 'session_id': '41'},
  ledger.filterEntry(2, 'future_kind', -2000),
  ledger.filterEntry(1, 'top_up', 50000),
];

void main() {
  testWidgets('idle_fee hiện "Phí chiếm chỗ", loại lạ hiện nhãn chung', (
    tester,
  ) async {
    final fixture = ledger.filterFixture(pages: {1: idleRows()}, total: 3);
    await ledger.openFilterCredit(tester, fixture);

    final rows = phase
        .container(tester)
        .read(creditTransactionsControllerProvider)
        .items;
    expect(rows.map((r) => r.kind), [
      LedgerKind.idleFee,
      LedgerKind.other,
      LedgerKind.topUp,
    ]);
    expect(rows.first.sessionId, '41');
    expect(rows.first.amountVnd, -15000);

    final idle = find.byKey(const ValueKey('credit-transaction-3'));
    await ledger.revealFilterTarget(tester, idle);
    expect(
      find.descendant(of: idle, matching: find.text('Phí chiếm chỗ')),
      findsOneWidget,
    );
    final other = find.byKey(const ValueKey('credit-transaction-2'));
    await ledger.revealFilterTarget(tester, other);
    expect(
      find.descendant(of: other, matching: find.text('Giao dịch khác')),
      findsOneWidget,
    );
  });

  testWidgets(
    'subscription_fee hiện "Phí gói thành viên", nằm trong "đã trừ"',
    (tester) async {
      final fixture = ledger.filterFixture(
        pages: {
          1: [
            ledger.filterEntry(2, 'subscription_fee', -99000),
            ledger.filterEntry(1, 'top_up', 500000),
          ],
        },
        total: 2,
      );
      await ledger.openFilterCredit(tester, fixture);
      final rows = phase
          .container(tester)
          .read(creditTransactionsControllerProvider)
          .items;
      expect(rows.first.kind, LedgerKind.subscriptionFee);
      final fee = find.byKey(const ValueKey('credit-transaction-2'));
      await ledger.revealFilterTarget(tester, fee);
      expect(
        find.descendant(of: fee, matching: find.text('Phí gói thành viên')),
        findsOneWidget,
      );
      await ledger.selectFilter(tester, CreditLedgerFilter.debits);
      await ledger.expectProjectedRows(tester, CreditLedgerFilter.debits, [
        '2',
      ]);
    },
  );

  testWidgets('lọc "đã trừ" gồm phí chiếm chỗ', (tester) async {
    final fixture = ledger.filterFixture(pages: {1: idleRows()}, total: 3);
    await ledger.openFilterCredit(tester, fixture);
    await ledger.selectFilter(tester, CreditLedgerFilter.debits);
    await ledger.expectProjectedRows(tester, CreditLedgerFilter.debits, [
      '3',
      '2',
    ]);
  });

  testWidgets(
    'đóng tài khoản: connector_not_released chặn và hiện câu rút súng',
    (tester) async {
      final api = phase.fixture(
        (r) async => reply(
          200,
          preview(
            blockers: [
              {'code': 'connector_not_released', 'session_id': '41'},
            ],
          ),
        ),
      );
      await closure.open(tester, api, AppLanguage.vietnamese);
      expect(closure.continueButton(tester).onPressed, isNull);
      expect(
        find.text(
          'Súng sạc của phiên gần đây chưa rút khỏi xe. Rút súng rồi thử lại sau ít phút.',
        ),
        findsOneWidget,
      );
      expect(closure.posts(api), 0);
    },
  );
}
