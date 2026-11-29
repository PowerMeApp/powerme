import 'dart:async';
import 'package:dio/dio.dart';
import 'package:driver_app/app/composition/api_app.dart';
import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/core/api/driver_api_exception.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/payments/application/credit_top_up_controller.dart';
import 'package:driver_app/features/payments/data/api_charging_credit_repository.dart';
import 'package:driver_app/features/payments/data/api_credit_top_up_repository.dart';
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;
import 'driver_api_widget_test.dart' show enterAccount;
import 'driver_discovery_fixture.dart' show page;

const _scope = AuthScope(principalId: '7', generation: 1);
const _missing = Object();
void main() {
  for (final field in ['unresolved_rfid_sessions', 'blocking_rfid_sessions']) {
    for (final bad in [_missing, null, -1, 1.5, '1', true, 9007199254740992]) {
      test('credit rejects $field = $bad', () async {
        final json = credit();
        if (identical(bad, _missing)) {
          json.remove(field);
        } else {
          json[field] = bad;
        }
        final session = sessionWith(
          fixture((r) async => reply(200, json), overrideCredit: true),
        );
        await session.signIn('test@example.invalid', 'password');
        await expectLater(
          ApiChargingCreditRepository(session).summary(_scope).result,
          throwsFormatException,
        );
      });
    }
  }
  test(
    'credit preserves typed counts and server amounts without reclassification',
    () async {
      var count = 0;
      final api = fixture(
        (r) async => reply(200, credit(unresolved: count, blocking: count)),
        overrideCredit: true,
      );
      final session = sessionWith(api);
      await session.signIn('test@example.invalid', 'password');
      final repository = ApiChargingCreditRepository(session);
      for (final value in [0, 2, 9007199254740991]) {
        count = value;
        final summary = await repository.summary(_scope).result;
        expect(summary.unresolvedRfidSessions, value);
        expect(summary.blockingRfidSessions, value);
        expect(summary.availableVnd, 150000);
        expect(summary.heldVnd, 50000);
      }
    },
  );
  for (final bad in [null, 'future', 1, false]) {
    test('top-up rejects present malformed refund status $bad', () async {
      final session = sessionWith(
        fixture((r) async => reply(200, {...order(), 'refund_status': bad})),
      );
      await session.signIn('test@example.invalid', 'password');
      await expectLater(
        ApiCreditTopUpRepository(session).status(_scope, '31').result,
        throwsA(isA<DriverApiException>()),
      );
    });
  }
  for (final (language, width, scale) in [
    (AppLanguage.vietnamese, 390.0, 1.0),
    (AppLanguage.english, 320.0, 2.0),
  ]) {
    final en = language == AppLanguage.english;
    for (final refund in [null, 'requested', 'failed', 'done']) {
      testWidgets('$language refund $refund is truthful at $width/$scale', (
        tester,
      ) async {
        layout(tester, width, scale);
        final api = fixture(
          (r) async => r.path == 'billing/top-ups/31'
              ? reply(200, {...order(), 'refund_status': ?refund})
              : throw StateError('Unexpected ${r.path}'),
        );
        await signIn(tester, api, language);
        await openTopUp(tester);
        await tap(tester, 'top-up-create');
        final title = switch (refund) {
          'done' => en ? 'Refund recorded' : 'Đã ghi nhận hoàn tiền',
          'failed' => en ? 'Refund needs attention' : 'Hoàn tiền cần xử lý',
          _ => en ? 'Refund pending' : 'Đang hoàn tiền',
        };
        expect(find.text(title), findsOneWidget);
        if (refund == 'done') {
          expect(
            find.textContaining(
              en ? 'Admin has recorded' : 'Quản trị viên đã ghi nhận',
            ),
            findsOneWidget,
          );
          expect(
            find.textContaining(en ? 'does not confirm' : 'chưa xác nhận'),
            findsOneWidget,
          );
        } else if (refund == 'failed') {
          expect(
            find.textContaining(en ? 'failed' : 'thất bại'),
            findsOneWidget,
          );
        } else if (refund == null) {
          expect(
            find.textContaining(
              en ? 'No refund result' : 'Chưa có kết quả hoàn tiền',
            ),
            findsOneWidget,
          );
        }
        expect(find.text('Top-up refunded'), findsNothing);
        expect(find.text('Giao dịch đã hoàn tiền'), findsNothing);
        expect(find.byKey(const Key('top-up-pay')), findsNothing);
        expect(tester.takeException(), isNull);
      });
    }
    for (final blocking in [0, 1]) {
      testWidgets(
        '$language RFID $blocking blocking differs from unresolved and clears on refresh',
        (tester) async {
          layout(tester, width, scale);
          var cleared = false;
          final api = fixture(
            (r) async => r.path == 'credit'
                ? reply(
                    200,
                    credit(
                      unresolved: cleared ? 0 : 2,
                      blocking: cleared ? 0 : blocking,
                    ),
                  )
                : throw StateError('Unexpected ${r.path}'),
            overrideCredit: true,
          );
          await signIn(tester, api, language);
          await tap(tester, 'nav-credit');
          final count = en
              ? 'RFID sessions awaiting settlement: 2'
              : 'Phiên RFID chưa quyết toán: 2';
          expect(find.text(count), findsOneWidget);
          final blocked = en
              ? 'cannot start charging or request a refund'
              : 'chưa thể bắt đầu sạc hoặc hoàn tiền';
          expect(
            find.textContaining(blocked),
            blocking > 0 ? findsOneWidget : findsNothing,
          );
          if (blocking == 0) {
            expect(
              find.textContaining(
                en ? 'do not by themselves block' : 'không tự chặn',
              ),
              findsOneWidget,
            );
          }
          expect(find.text(en ? '150,000 VND' : '150.000 đ'), findsOneWidget);
          cleared = true;
          await tap(tester, 'refresh-credit-balance');
          expect(find.text(count), findsNothing);
          expect(find.textContaining(blocked), findsNothing);
          expect(
            find.textContaining(
              en ? 'RFID sessions awaiting' : 'Phiên RFID chưa quyết toán',
            ),
            findsNothing,
          );
          expect(tester.takeException(), isNull);
          expect(
            api.requests.where((r) => r.method != 'GET').map((r) => r.path),
            ['auth/login'],
          );
        },
      );
    }
  }
  testWidgets(
    'manual refund refresh reads requested failed done without payment polling',
    (tester) async {
      String? refund = 'requested';
      var reads = 0;
      final api = fixture((r) async {
        if (r.path != 'billing/top-ups/31') {
          throw StateError('Unexpected top-up read');
        }
        reads++;
        return reply(200, {...order(), 'refund_status': ?refund});
      });
      await signIn(tester, api, AppLanguage.vietnamese);
      await openTopUp(tester);
      await tap(tester, 'top-up-create');
      expect(find.text('Đang hoàn tiền'), findsOneWidget);
      for (final (next, title) in [
        ('failed', 'Hoàn tiền cần xử lý'),
        ('done', 'Đã ghi nhận hoàn tiền'),
        (null, 'Đang hoàn tiền'),
      ]) {
        refund = next;
        await tap(tester, 'top-up-check');
        expect(find.text(title), findsOneWidget);
        expect(find.byKey(const Key('top-up-pay')), findsNothing);
      }
      expect(
        tester.getTopLeft(find.byKey(const Key('top-up-new'))).dy -
            tester.getBottomLeft(find.byKey(const Key('top-up-check'))).dy,
        greaterThanOrEqualTo(8),
      );
      expect(reads, 4);
      await tester.pump(const Duration(seconds: 65));
      expect(reads, 4);
      expect(
        api.requests.where((r) => r.path == 'billing/top-ups'),
        hasLength(1),
      );
      expect(
        tester.getSize(find.byKey(const Key('top-up-check'))).height,
        greaterThanOrEqualTo(48),
      );
    },
  );
  testWidgets('late refund result cannot cross logout and new login', (
    tester,
  ) async {
    final late = Completer<ResponseBody>();
    final api = fixture(
      (r) async => r.path == 'billing/top-ups/31'
          ? late.future
          : throw StateError('Unexpected ${r.path}'),
    );
    await signIn(tester, api, AppLanguage.vietnamese);
    await openTopUp(tester);
    await visible(tester, 'top-up-create');
    await tester.tap(find.byKey(const Key('top-up-create')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    expect(
      api.requests.where((r) => r.path == 'billing/top-ups/31'),
      hasLength(1),
    );
    final ref = container(tester);
    ref.read(authControllerProvider.notifier).signOut();
    await tester.pumpAndSettle();
    await enterAccount(tester);
    late.complete(reply(200, {...order(), 'refund_status': 'done'}));
    await tester.pumpAndSettle();
    expect(ref.read(creditTopUpProvider).order, isNull);
    expect(ref.read(creditTopUpProvider).tracking, isFalse);
    expect(find.text('Đã ghi nhận hoàn tiền'), findsNothing);
    expect(tester.takeException(), isNull);
  });
}

Map<String, Object?> credit({int unresolved = 0, int blocking = 0}) => {
  'balance_vnd': 200000,
  'held_vnd': 50000,
  'available_vnd': 150000,
  'status': 'active',
  'updated_at': '2026-11-29T00:00:00Z',
  'unresolved_rfid_sessions': unresolved,
  'blocking_rfid_sessions': blocking,
};
Map<String, Object?> order({String status = 'refunded'}) {
  final now = DateTime.now().toUtc();
  return {
    'top_up_id': '31',
    'status': status,
    'amount_vnd': 200000,
    'points_redeemed': 0,
    'points_discount_vnd': 0,
    'amount_paid_vnd': 200000,
    'created_at': now.subtract(const Duration(minutes: 5)).toIso8601String(),
    'expires_at': now.add(const Duration(minutes: 10)).toIso8601String(),
    'payment_url': null,
  };
}

DriverApiFixture fixture(
  Future<ResponseBody> Function(RequestOptions) handler, {
  bool overrideCredit = false,
}) {
  var signIns = 0;
  return DriverApiFixture(
    (r) async => switch (r.path) {
      'auth/login' => reply(200, tokens(++signIns == 1 ? accessA : accessB)),
      'me' => reply(
        200,
        account(
          id: r.headers['Authorization'] == 'Bearer $accessA' ? '7' : '8',
        ),
      ),
      'stations' => reply(200, page([])),
      'credit' when !overrideCredit => reply(200, credit()),
      'credit/transactions' => reply(200, {
        'items': [],
        'total': 0,
        'page': 1,
        'page_size': 20,
      }),
      'billing/top-ups/quote' => reply(200, {
        'points_available': 0,
        'max_points': 0,
        'max_discount_vnd': 0,
      }),
      'billing/top-ups' => reply(201, order(status: 'pending')),
      _ => handler(r),
    },
  );
}

ProviderContainer container(WidgetTester tester) =>
    ProviderScope.containerOf(tester.element(find.byType(MaterialApp)));
Future<void> signIn(
  WidgetTester tester,
  DriverApiFixture api,
  AppLanguage language, {
  GlobalKey? boundaryKey,
}) async {
  await tester.pumpWidget(
    RepaintBoundary(
      key: boundaryKey,
      child: ApiApp(
        config: ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        httpAdapter: api,
      ),
    ),
  );
  await tester.pumpAndSettle();
  await enterAccount(tester);
  container(
    tester,
  ).read(profileControllerProvider.notifier).selectLanguage(language);
  await tester.pumpAndSettle();
}

Future<void> openTopUp(WidgetTester tester) async {
  await tap(tester, 'nav-credit');
  await tap(tester, 'open-credit-top-up');
  await tap(tester, 'top-up-preset-200000');
  await tester.pump(const Duration(milliseconds: 400));
  await tester.pumpAndSettle();
}

void layout(WidgetTester tester, double width, double scale) {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = Size(width, 844);
  tester.platformDispatcher.textScaleFactorTestValue = scale;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
}

Future<void> visible(WidgetTester tester, String key) async {
  final finder = find.byKey(Key(key));
  if (finder.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      finder,
      250,
      scrollable: find.byType(Scrollable).first,
    );
  }
  await tester.ensureVisible(finder);
  await tester.pump();
}

Future<void> tap(WidgetTester tester, String key) async {
  await visible(tester, key);
  await tester.tap(find.byKey(Key(key)));
  await tester.pumpAndSettle();
}
