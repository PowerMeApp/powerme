import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/domain/history_month.dart';
import 'package:driver_app/core/widgets/history_transaction_row.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/payments/application/charging_credit_controller.dart';
import 'package:driver_app/features/payments/data/api_charging_credit_repository.dart';
import 'package:driver_app/features/payments/domain/charging_credit.dart';
import 'package:driver_app/features/reservations/presentation/reservation_screens.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'credit_ledger_filter_test.dart' as ledger;
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;
import 'driver_api_widget_test.dart' show enterAccount;
import 'phase1_refund_rfid_test.dart' as phase;
import 'reservation_test.dart' show bookingJson;

const _missing = Object();
Map<String, Object?> fee({
  Object? number = 42,
  String kind = 'reservation_fee',
}) => {
  ...ledger.filterEntry(3, kind, -10000),
  'reservation_id': '9007199254740993',
  if (!identical(number, _missing)) 'reservation_no': number,
};

DriverApiFixture fixture(List<Map<String, Object?>> rows, {int? total}) {
  final base = ledger.filterFixture(
    pages: {1: rows},
    total: total ?? rows.length,
  );
  return DriverApiFixture((r) async {
    if (r.path == 'reservations/42') {
      return reply(200, {
        ...bookingJson(status: 'cancelled_late'),
        'fee_vnd': '10000',
      });
    }
    if (r.path == 'reservations') {
      return reply(200, {'items': [], 'total': 0, 'page': 1, 'page_size': 20});
    }
    return base.handler(r);
  });
}

void main() {
  test(
    'decoder uses only valid public integers and never substitutes internal ID',
    () async {
      Object? number = _missing;
      final api = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'credit/transactions' => reply(200, {
            'items': [fee(number: number)],
            'total': 1,
            'page': 1,
            'page_size': 20,
          }),
          _ => throw StateError('Unexpected ${r.path}'),
        },
      );
      final session = sessionWith(api);
      await session.signIn('test@example.invalid', 'password');
      final repo = ApiChargingCreditRepository(session);
      const scope = AuthScope(principalId: '7', generation: 1);
      for (final value in [
        _missing,
        null,
        1,
        42,
        2147483647,
        0,
        -1,
        2147483648,
        '42',
        '01',
        '42/cancel',
        1.5,
        true,
      ]) {
        number = value;
        final entry = (await repo.transactions(scope, 1).result).items.single;
        expect(
          entry.reservationNumber,
          value is int && value >= 1 && value <= 2147483647 ? value : null,
          reason: '$value',
        );
        expect(entry.kind, LedgerKind.reservationFee);
        expect(entry.amountVnd, -10000);
      }
    },
  );

  testWidgets(
    'fee tap opens public booking directly; Back retains pages, filters and offset',
    (tester) async {
      phase.layout(tester, 390, 1);
      final api = fixture([
        ledger.filterEntry(9, 'top_up', 200000),
        ...List.generate(10, (i) => {...fee(), 'transaction_id': '${20 + i}'}),
        fee(),
      ], total: 30);
      await ledger.openFilterCredit(tester, api);
      final c = phase.container(tester), router = c.read(routerProvider);
      await phase.tap(tester, 'load-more-credit');
      await ledger.revealFilterTarget(
        tester,
        find.byKey(const Key('open-credit-filters')),
      );
      await ledger.selectFilter(tester, CreditLedgerFilter.reservationFees);
      c
          .read(creditHistoryMonthProvider.notifier)
          .select(const HistoryMonth(2026, 11));
      await tester.pumpAndSettle();
      final loaded = c.read(creditTransactionsControllerProvider);
      final reads = api.requests
          .where((r) => r.path == 'credit/transactions')
          .length;
      await ledger.revealFilterTarget(
        tester,
        find.byKey(const Key('credit-transaction-3')),
      );
      final position = tester
          .state<ScrollableState>(find.byType(Scrollable).first)
          .position;
      final offset = position.pixels;
      expect(offset, greaterThan(0));
      await tester.tap(find.byKey(const Key('credit-transaction-3')));
      await tester.pumpAndSettle();
      expect(find.byType(ReservationDetailScreen), findsOneWidget);
      expect(
        tester
            .widget<ReservationDetailScreen>(
              find.byType(ReservationDetailScreen),
            )
            .number,
        '42',
      );
      expect(find.byType(BottomSheet), findsNothing);
      expect(
        api.requests.where((r) => r.path == 'reservations/42'),
        hasLength(1),
      );
      expect(
        api.requests.where((r) => r.path.contains('9007199254740993')),
        isEmpty,
      );
      final activeReads = api.requests.where((r) => r.path == 'reservations');
      expect(activeReads, hasLength(1));
      expect(activeReads.single.queryParameters['status'], 'active');
      expect(activeReads.single.queryParameters['page'], 1);
      router.pop();
      await tester.pumpAndSettle();
      expect(
        identical(c.read(creditTransactionsControllerProvider), loaded),
        isTrue,
      );
      expect(
        c.read(creditLedgerFilterProvider),
        CreditLedgerFilter.reservationFees,
      );
      expect(c.read(creditHistoryMonthProvider), const HistoryMonth(2026, 11));
      expect(position.pixels, closeTo(offset, .1));
      expect(
        api.requests.where((r) => r.path == 'credit/transactions').length,
        reads,
      );
      expect(api.requests.where((r) => r.method != 'GET').map((r) => r.path), [
        'auth/login',
      ]);
      expect(tester.takeException(), isNull);
    },
  );

  for (final number in [_missing, null, '42/cancel']) {
    testWidgets('fee without valid public number keeps receipt: $number', (
      tester,
    ) async {
      phase.layout(tester, 390, 1);
      final api = fixture([fee(number: number)]);
      await ledger.openFilterCredit(tester, api);
      await phase.tap(tester, 'credit-transaction-3');
      expect(find.byType(BottomSheet), findsOneWidget);
      expect(find.text('Mã giao dịch'), findsOneWidget);
      expect(find.byType(ReservationDetailScreen), findsNothing);
      expect(
        api.requests.where((r) => r.path.startsWith('reservations')),
        isEmpty,
      );
      expect(find.textContaining('Xem lượt đặt'), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets(
    'non-fee row with public number still opens its existing receipt',
    (tester) async {
      phase.layout(tester, 390, 1);
      final api = fixture([fee(kind: 'adjustment')]);
      await ledger.openFilterCredit(tester, api);
      await phase.tap(tester, 'credit-transaction-3');
      expect(find.byType(BottomSheet), findsOneWidget);
      expect(find.byType(ReservationDetailScreen), findsNothing);
      expect(
        api.requests.where((r) => r.path.startsWith('reservations')),
        isEmpty,
      );
    },
  );

  testWidgets('captured fee tap cannot navigate after logout or owner change', (
    tester,
  ) async {
    phase.layout(tester, 390, 1);
    final api = fixture([fee()]);
    await ledger.openFilterCredit(tester, api);
    final c = phase.container(tester);
    await phase.visible(tester, 'credit-transaction-3');
    final stale = tester
        .widget<HistoryTransactionRow>(
          find.descendant(
            of: find.byKey(const Key('credit-transaction-3')),
            matching: find.byType(HistoryTransactionRow),
          ),
        )
        .onTap!;
    c.read(authControllerProvider.notifier).signOut();
    stale();
    await tester.pumpAndSettle();
    await enterAccount(tester);
    c.read(routerProvider).go('/credit');
    await tester.pumpAndSettle();
    expect(c.read(authScopeProvider).principalId, '8');
    stale();
    await tester.pumpAndSettle();
    expect(find.byType(ReservationDetailScreen), findsNothing);
    expect(find.byType(BottomSheet), findsNothing);
    expect(
      api.requests.where((r) => r.path.startsWith('reservations')),
      isEmpty,
    );
    expect(tester.takeException(), isNull);
  });
}
