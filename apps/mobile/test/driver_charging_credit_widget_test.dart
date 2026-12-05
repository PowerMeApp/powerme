import 'package:driver_app/features/charging/application/owned_sessions_controller.dart';
import 't146_session_fixture.dart';
import 'dart:async';

import 'package:dio/dio.dart';
import 'package:driver_app/app/composition/api_app.dart';
import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show enterAccount;
import 'driver_discovery_fixture.dart' show page;

void main() {
  testWidgets(
    'account credit uses server amounts and retries the selected page',
    (tester) async {
      var summaries = 0;
      var secondPages = 0;
      final queries = <Map<String, dynamic>>[];
      final fixture = DriverApiFixture((request) async {
        switch (request.path) {
          case 'auth/login':
            return reply(200, tokens(accessA));
          case 'me':
            return reply(200, account());
          case 'stations':
            return reply(200, page([]));
          case 'credit':
            expect(request.queryParameters, isEmpty);
            return ++summaries == 1
                ? reply(503, {'error': 'unavailable'})
                : reply(
                    200,
                    _credit(
                      balance: -5000,
                      held: 1000,
                      available: -6000,
                      status: 'in_shortfall',
                    ),
                  );
          case 'credit/transactions':
            queries.add(request.queryParameters);
            final current = request.queryParameters['page'] as int;
            if (current == 1) {
              return reply(
                200,
                _ledger(
                  1,
                  21,
                  List.generate(20, (i) => _entry(21 - i, -123456)),
                ),
              );
            }
            return ++secondPages == 1
                ? reply(503, {'error': 'unavailable'})
                : reply(200, _ledger(2, 21, [_entry(1, 200000)]));
          default:
            throw StateError('Unexpected path');
        }
      });

      await _signIn(tester, fixture);
      await _openCredit(tester);
      expect(find.text('Chưa tải được số dư tín dụng.'), findsOneWidget);
      await _tap(tester, find.text('Thử tải lại số dư'));
      expect(find.text('Thiếu hụt tín dụng'), findsOneWidget);
      expect(find.text('−5.000 đ'), findsOneWidget);
      expect(find.text('1.000 đ'), findsOneWidget);
      expect(find.text('−6.000 đ'), findsOneWidget);
      await _scrollTo(tester, find.byKey(const Key('credit-transaction-21')));
      expect(find.text('−123.456 đ'), findsWidgets);
      await _tap(tester, find.text('Tải thêm'));
      await _scrollTo(tester, find.text('Chưa tải được giao dịch tín dụng.'));
      expect(find.text('Chưa có giao dịch.'), findsNothing);
      await _tap(tester, find.text('Thử tải lại giao dịch'));
      await _scrollTo(tester, find.text('+200.000 đ'));
      expect(find.text('+200.000 đ'), findsOneWidget);
      expect(find.byKey(const Key('load-more-credit')), findsNothing);
      expect(find.text('Trang 2'), findsNothing);
      expect(queries, [
        {'page': 1, 'page_size': 20},
        {'page': 2, 'page_size': 20},
        {'page': 2, 'page_size': 20},
      ]);
      expect(
        fixture.requests.where((r) => r.path.startsWith('billing/')),
        isEmpty,
      );
    },
  );

  testWidgets(
    'owned history pages independently from credit and reads owned statements',
    (tester) async {
      var reads = 0;
      final fixture = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'stations' => reply(200, page([])),
          'credit' => reply(200, _credit(balance: 5000, available: 5000)),
          'sessions' when r.queryParameters['page'] == 1 => reply(
            200,
            ownedPageJson([], total: 23),
          ),
          'sessions' => reply(
            200,
            ownedPageJson(
              [
                ownedSessionJson(
                  id: '9223372036854775807',
                  origin: 'app_qr',
                  status: 'closed',
                  stopped: true,
                  statement: true,
                  amount: 45000,
                ),
                ownedSessionJson(id: '79', status: 'closed', stopped: true),
              ],
              total: 23,
              page: 2,
            ),
          ),
          'credit/transactions' when r.queryParameters['page'] == 1 => reply(
            200,
            _ledger(1, 23, List.generate(20, (i) => _entry(23 - i, 20000))),
          ),
          'credit/transactions' => reply(
            200,
            _ledger(2, 23, [
              _entry(3, -45000)..['session_id'] = '9223372036854775807',
              _entry(2, -1000)..remove('session_id'),
              _entry(1, 10000),
            ]),
          ),
          'sessions/9223372036854775807/statement' => reply(200, {
            'session_id': '9223372036854775807',
            'driver_id': ++reads == 1 ? '8' : '7',
            'energy_wh': 10000,
            'amount_vnd': 45000,
            'earned_points': 45,
            'created_at': '2026-11-17T00:00:00Z',
          }),
          _ => throw StateError('Unexpected ${r.method} ${r.path}'),
        },
      );

      await _signIn(tester, fixture);
      await _tap(tester, find.byKey(const Key('nav-history')));
      expect(find.text('Các phiên sạc của bạn'), findsOneWidget);
      expect(find.text('Chưa có phiên sạc.'), findsOneWidget);
      expect(find.text('Nạp tín dụng'), findsNothing);
      expect(fixture.requests.where((r) => r.path == 'credit'), isEmpty);
      await _tap(tester, find.text('Tải thêm'));
      await _scrollTo(tester, find.textContaining('RFID'));
      expect(find.textContaining('RFID'), findsOneWidget);
      await tester.drag(find.byType(Scrollable).last, const Offset(0, 1500));
      await tester.pumpAndSettle();
      expect(find.text('Nạp tín dụng'), findsNothing);
      expect(
        find.byKey(const Key('open-owned-session-9223372036854775807')),
        findsOneWidget,
      );
      final historyScroll = tester.state<ScrollableState>(
        find.byType(Scrollable).first,
      );
      final historyController = ProviderScope.containerOf(
        tester.element(find.byType(MaterialApp)),
      ).read(sessionHistoryControllerProvider);
      final loadedRows = historyController.items;
      await _tap(
        tester,
        find.byKey(const Key('open-owned-session-9223372036854775807')),
      );
      final historyOffset = historyScroll.position.pixels;
      expect(
        find.text('Bảng kê chưa có. Bạn có thể thử tải lại.'),
        findsOneWidget,
      );
      expect(find.text('Điểm nhận được'), findsNothing);
      await _tap(tester, find.text('Tải lại bảng kê'));
      expect(reads, 2);
      final sheet = find.byType(BottomSheet);
      expect(
        find.descendant(of: sheet, matching: find.text('9223372036854775807')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: sheet,
          matching: find.text('07:00 · 17/11/2026 ICT'),
        ),
        findsOneWidget,
      );
      expect(find.text('Điểm nhận được'), findsOneWidget);
      expect(find.text('45'), findsOneWidget);
      await _tap(tester, find.byTooltip('Đóng bảng kê'));
      await tester.pumpAndSettle();
      expect(historyController.items, same(loadedRows));
      expect(historyScroll.position.pixels, historyOffset);
      expect(
        fixture.requests
            .where((r) => r.path == 'sessions')
            .map((r) => r.queryParameters['page']),
        [1, 2],
      );
      expect(
        fixture.requests.where((r) => r.path.endsWith('/progress')),
        isEmpty,
      );
      expect(
        fixture.requests.where((r) => r.method == 'POST').map((r) => r.path),
        ['auth/login'],
      );

      expect(sheet, findsNothing);
      await _tap(tester, find.byKey(const Key('nav-credit')));
      expect(find.text('Giao dịch tín dụng'), findsOneWidget);
      expect(find.text('Nạp tín dụng'), findsWidgets);
      expect(find.text('Xem bảng kê'), findsNothing);
    },
  );

  testWidgets('refresh and logout discard previous credit and ledger results', (
    tester,
  ) async {
    final lateBalance = Completer<ResponseBody>();
    final lateLedger = Completer<ResponseBody>();
    var signIns = 0;
    var firstSummaryReads = 0;
    final fixture = DriverApiFixture((request) async {
      final bearer = request.headers['Authorization'];
      switch (request.path) {
        case 'auth/login':
          return reply(200, tokens(++signIns == 1 ? accessA : accessB));
        case 'auth/refresh':
          return reply(200, tokens(accessA, login: false));
        case 'me':
          return reply(
            200,
            account(id: bearer == 'Bearer $accessA' ? '7' : '8'),
          );
        case 'stations':
          return reply(200, page([]));
        case 'credit' when bearer == 'Bearer $accessA':
          return switch (++firstSummaryReads) {
            1 => reply(
              200,
              _credit(
                balance: 999999,
                available: 999999,
                unresolved: 2,
                blocking: 1,
              ),
            ),
            2 => reply(401, {'error': 'token_expired'}),
            _ => lateBalance.future,
          };
        case 'credit':
          return reply(200, _credit(status: 'none'));
        case 'credit/transactions' when bearer == 'Bearer $accessA':
          return lateLedger.future;
        case 'credit/transactions':
          return reply(200, _ledger(1, 0, []));
        default:
          throw StateError('Unexpected path');
      }
    });

    await _signIn(tester, fixture);
    await _openCredit(tester, settle: false);
    expect(find.text('999.999 đ'), findsNWidgets(3));
    expect(find.text('Phiên RFID chưa quyết toán: 2'), findsOneWidget);
    await _tap(tester, find.text('Cập nhật số dư'), settle: false);
    expect(firstSummaryReads, 3);
    expect(find.text('999.999 đ'), findsNothing);
    expect(find.textContaining('Phiên RFID chưa quyết toán'), findsNothing);

    final ref = ProviderScope.containerOf(
      tester.element(find.byType(Scaffold).last),
    );
    ref.read(authControllerProvider.notifier).signOut();
    await tester.pumpAndSettle();
    await enterAccount(tester);
    await _openCredit(tester);
    expect(find.text('Chưa có tài khoản tín dụng'), findsOneWidget);
    await _scrollTo(tester, find.text('Chưa có giao dịch.'));
    expect(find.text('Chưa có giao dịch.'), findsOneWidget);
    lateBalance.complete(
      reply(
        200,
        _credit(balance: 888888, available: 888888, unresolved: 3, blocking: 2),
      ),
    );
    lateLedger.complete(reply(200, _ledger(1, 1, [_entry(1, -777777)])));
    await tester.pumpAndSettle();
    tester
        .state<ScrollableState>(find.byType(Scrollable).last)
        .position
        .jumpTo(0);
    await tester.pumpAndSettle();
    expect(find.text('Chưa có tài khoản tín dụng'), findsOneWidget);
    expect(find.text('888.888 đ'), findsNothing);
    expect(find.textContaining('Phiên RFID chưa quyết toán'), findsNothing);
    expect(
      find.textContaining('chưa thể bắt đầu sạc hoặc hoàn tiền'),
      findsNothing,
    );
    expect(find.text('−777.777 đ'), findsNothing);
    await _scrollTo(tester, find.text('Chưa có giao dịch.'));
    expect(find.text('Chưa có giao dịch.'), findsOneWidget);
    expect(
      fixture.requests.where((r) => r.path == 'auth/refresh'),
      hasLength(1),
    );
  });
}

Map<String, Object?> _credit({
  int balance = 0,
  int held = 0,
  int available = 0,
  String status = 'active',
  int unresolved = 0,
  int blocking = 0,
}) => {
  'balance_vnd': balance,
  'held_vnd': held,
  'available_vnd': available,
  'unresolved_rfid_sessions': unresolved,
  'blocking_rfid_sessions': blocking,
  'status': status,
  'updated_at': status == 'none' ? null : '2026-11-17T00:00:00Z',
};

Map<String, Object?> _entry(int number, int amount) => {
  'transaction_id': '$number',
  'entry_no': number,
  'transaction_type': amount < 0 ? 'session_debit' : 'top_up',
  'amount_vnd': amount,
  'balance_after_vnd': 0,
  'session_id': amount < 0 ? '78' : null,
  'top_up_id': amount > 0 ? '79' : null,
  'reservation_id': null,
  'created_at': '2026-11-17T00:00:00Z',
};

Map<String, Object> _ledger(
  int page,
  int total,
  List<Map<String, Object?>> items,
) => {'items': items, 'total': total, 'page': page, 'page_size': 20};

Future<void> _signIn(WidgetTester tester, DriverApiFixture fixture) async {
  await tester.pumpWidget(
    ApiApp(
      config: ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
      httpAdapter: fixture,
    ),
  );
  await tester.pumpAndSettle();
  await enterAccount(tester);
}

Future<void> _openCredit(WidgetTester tester, {bool settle = true}) async {
  await _tap(tester, find.byKey(const Key('nav-account')));
  await _tap(tester, find.text('Tín dụng sạc'), settle: settle);
}

Future<void> _scrollTo(WidgetTester tester, Finder finder) async {
  if (finder.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      finder,
      350,
      scrollable: find.byType(Scrollable).last,
    );
  }
  await tester.ensureVisible(finder);
  await tester.pump();
}

Future<void> _tap(
  WidgetTester tester,
  Finder finder, {
  bool settle = true,
}) async {
  await _scrollTo(tester, finder);
  await tester.tap(finder);
  if (settle) {
    await tester.pumpAndSettle();
  } else {
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
  }
}
