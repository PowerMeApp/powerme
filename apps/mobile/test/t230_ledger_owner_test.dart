import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/core/widgets/history_transaction_row.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/app/router.dart';
import 'credit_ledger_filter_test.dart' as ledger;
import 'phase1_refund_rfid_test.dart' as phase;
import 'driver_api_widget_test.dart' show enterAccount;

void main() {
  testWidgets(
    'stale ledger row cannot bind A receipt to B; open receipt clears on owner change',
    (tester) async {
      phase.layout(tester, 390, 1);
      await ledger.openFilterCredit(tester, ledger.filterFixture());
      final c = phase.container(tester);
      await phase.visible(tester, 'credit-transaction-9');
      final row = tester.widget<HistoryTransactionRow>(
        find.descendant(
          of: find.byKey(const Key('credit-transaction-9')),
          matching: find.byType(HistoryTransactionRow),
        ),
      );
      final stale = row.onTap!;
      c.read(authControllerProvider.notifier).signOut();
      await tester.pumpAndSettle();
      await enterAccount(tester);
      c.read(routerProvider).go('/credit');
      await tester.pumpAndSettle();
      expect(c.read(authScopeProvider).principalId, '8');
      stale();
      await tester.pumpAndSettle();
      expect(find.byType(BottomSheet), findsNothing);
      await phase.tap(tester, 'credit-transaction-9');
      expect(find.byType(BottomSheet), findsOneWidget);
      c.read(authControllerProvider.notifier).signOut();
      await tester.pumpAndSettle();
      expect(
        find.descendant(of: find.byType(BottomSheet), matching: find.text('9')),
        findsNothing,
      );
      stale();
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    },
  );
}
