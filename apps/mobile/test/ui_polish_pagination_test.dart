import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/payments/application/charging_credit_controller.dart';
import 'package:driver_app/features/payments/data/api_charging_credit_repository.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;
import 'phase1_refund_rfid_test.dart' as phase;

Map<String, Object?> entry(String id, int amount) => {
  'transaction_id': id,
  'entry_no': int.parse(id),
  'transaction_type': 'top_up',
  'amount_vnd': amount,
  'balance_after_vnd': amount,
  'session_id': null,
  'top_up_id': id,
  'reservation_id': null,
  'created_at': '2026-11-29T00:00:00Z',
};
Map<String, Object?> ledger(
  List<Map<String, Object?>> rows, {
  int page = 1,
  int total = 2,
}) => {'items': rows, 'page': page, 'page_size': 20, 'total': total};
void main() {
  test(
    'credit adapter retains transaction identity and rejects missing or malformed ID',
    () async {
      Object? id = '2';
      final api = phase.fixture(
        (r) async => reply(
          200,
          ledger([
            {...entry('2', 100), 'transaction_id': id},
          ]),
        ),
        overrideCredit: true,
      );
      // Use a direct fixture so the stock empty-ledger helper does not intercept this endpoint.
      final direct = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'credit/transactions' => reply(
            200,
            ledger([
              {...entry('2', 100), 'transaction_id': id},
            ]),
          ),
          _ => api.handler(r),
        },
      );
      final session = sessionWith(direct);
      await session.signIn('test@example.invalid', 'password');
      final repo = ApiChargingCreditRepository(session);
      const scope = AuthScope(principalId: '7', generation: 1);
      expect(
        (await repo.transactions(scope, 1).result).items.single.transactionId,
        '2',
      );
      for (final bad in [null, 2, '0', '02', '']) {
        id = bad;
        await expectLater(
          repo.transactions(scope, 1).result,
          throwsFormatException,
        );
      }
    },
  );
  for (final status in ['credited', 'refunded']) {
    testWidgets(
      '$status return refreshes balance and appended ledger together',
      (tester) async {
        phase.layout(tester, 390, 1);
        var posted = false;
        var ledgerReads = 0;
        var balanceReads = 0;
        final api = DriverApiFixture(
          (r) async => switch (r.path) {
            'auth/login' => reply(200, tokens(accessA)),
            'me' => reply(200, account(id: '7')),
            'stations' => reply(200, {
              'items': [],
              'total': 0,
              'page': 1,
              'page_size': 20,
            }),
            'credit' => reply(200, {
              ...phase.credit(),
              'balance_vnd': ++balanceReads == 1 ? 12345 : 56789,
            }),
            'credit/transactions' => reply(
              200,
              ledger([
                entry('2', ++ledgerReads == 1 ? 12345 : 56789),
                entry('1', posted ? 56789 : 12345),
              ]),
            ),
            'billing/top-ups/quote' => reply(200, {
              'points_available': 0,
              'max_points': 0,
              'max_discount_vnd': 0,
            }),
            'billing/top-ups' => reply(201, phase.order(status: 'pending')),
            'billing/top-ups/31' => () {
              posted = true;
              return reply(200, phase.order(status: status));
            }(),
            _ => throw StateError('Unexpected fixture path'),
          },
        );
        await phase.signIn(tester, api, AppLanguage.vietnamese);
        await phase.openTopUp(tester);
        expect(ledgerReads, 1);
        await phase.tap(tester, 'top-up-create');
        final container = phase.container(tester);
        container.read(routerProvider).pop();
        await tester.pumpAndSettle();
        expect(balanceReads, 2);
        expect(ledgerReads, 2);
        final rows = container.read(creditTransactionsControllerProvider).items;
        expect(rows.map((e) => e.transactionId), ['2', '1']);
        expect(rows.map((e) => e.amountVnd), [56789, 56789]);
        expect(
          api.requests.where(
            (r) => r.path == 'billing/top-ups' && r.method == 'POST',
          ),
          hasLength(1),
        );
        expect(
          api.requests
              .where((r) => r.path == 'credit/transactions')
              .every(
                (r) =>
                    r.queryParameters['page'] == 1 &&
                    r.queryParameters['page_size'] == 20,
              ),
          isTrue,
        );
        expect(tester.takeException(), isNull);
      },
    );
  }
  testWidgets(
    'ledger append failure preserves prior rows and retries same page with no automatic reads',
    (tester) async {
      phase.layout(tester, 390, 1);
      var fail = true;
      final calls = <int>[];
      final api = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'stations' => reply(200, {
            'items': [],
            'total': 0,
            'page': 1,
            'page_size': 20,
          }),
          'credit' => reply(200, phase.credit()),
          'credit/transactions' => () {
            final p = r.queryParameters['page'] as int;
            calls.add(p);
            if (p == 2 && fail) return reply(503, {'error': 'unavailable'});
            return reply(
              200,
              ledger(
                p == 1
                    ? [entry('3', 100), entry('2', 100)]
                    : [entry('2', 100), entry('1', 100)],
                page: p,
                total: 21,
              ),
            );
          }(),
          _ => throw StateError('Unexpected fixture path'),
        },
      );
      await phase.signIn(tester, api, AppLanguage.vietnamese);
      await phase.tap(tester, 'nav-credit');
      final container = phase.container(tester);
      await phase.tap(tester, 'load-more-credit');
      final controller = container.read(creditTransactionsControllerProvider);
      expect(controller.items.map((r) => r.transactionId), ['3', '2']);
      expect(calls, [1, 2]);
      fail = false;
      await phase.tap(tester, 'retry-credit-ledger');
      expect(controller.items.map((r) => r.transactionId), ['3', '2', '1']);
      expect(calls, [1, 2, 2]);
      expect(find.byKey(const Key('load-more-credit')), findsNothing);
      expect(find.textContaining('Trang '), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );
}
