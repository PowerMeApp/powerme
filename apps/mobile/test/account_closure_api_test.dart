import 'package:dio/dio.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/profile/data/api_account_closure_repository.dart';
import 'package:driver_app/features/profile/domain/account_closure.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;

const scope = AuthScope(principalId: '7', generation: 1);
Map<String, Object?> preview({
  int balance = 12000,
  List<Object?> blockers = const [],
}) => {
  'balance_vnd': balance,
  'refundable_vnd': 10000,
  'non_refundable_vnd': 2000,
  'waived_vnd': 12000,
  'points_forfeited': 42,
  'blockers': blockers,
};
Map<String, Object?> receipt() => {
  'closed': true,
  'closure_ref': 'DC-7-20261130120000',
  'refund_ids': ['31'],
  'refund_total_vnd': 10000,
  'non_refundable_vnd': 2000,
  'waived_vnd': 0,
  'points_forfeited': 42,
};
DriverApiFixture closureFixture(
  Future<ResponseBody> Function(RequestOptions) handler,
) => DriverApiFixture(
  (r) async => switch (r.path) {
    'auth/login' => reply(200, tokens(accessA)),
    'me' => reply(200, account(id: '7')),
    _ => handler(r),
  },
);

void main() {
  test('actual preview and receipt preserve server amounts and IDs', () async {
    final api = closureFixture((r) async {
      expect(r.queryParameters, isEmpty);
      if (r.method == 'GET') return reply(200, preview());
      expect(r.path, 'me/account/close');
      expect(r.data, {'waive_balance': false});
      return reply(200, receipt());
    });
    final session = sessionWith(api);
    await session.signIn('test@example.invalid', 'password');
    final repo = ApiAccountClosureRepository(session);
    final p = await repo.preview(scope).result;
    expect(p.refundableVnd, 10000);
    expect(p.nonRefundableVnd, 2000);
    expect(p.pointsForfeited, 42);
    final r = await repo.close(scope, waiveBalance: false).result;
    expect(r.closureRef, 'DC-7-20261130120000');
    expect(r.refundIds, ['31']);
    expect(r.refundTotalVnd, 10000);
  });
  test('409 retains all fresh blockers including unknown codes', () async {
    final session = sessionWith(
      closureFixture(
        (r) async => reply(409, {
          'error': 'account_closure_blocked',
          'blockers': [
            {'code': 'rfid_hold', 'session_id': '99'},
            {'code': 'future_blocker'},
          ],
        }),
      ),
    );
    await session.signIn('test@example.invalid', 'password');
    await expectLater(
      ApiAccountClosureRepository(
        session,
      ).close(scope, waiveBalance: true).result,
      throwsA(
        isA<ClosureBlocked>().having(
          (e) => e.blockers.map((b) => b.code).toList(),
          'codes',
          ['rfid_hold', 'future_blocker'],
        ),
      ),
    );
  });
  for (final status in [401, 503]) {
    test('closure POST $status never blindly replays', () async {
      final api = closureFixture(
        (r) async => reply(status, {
          'error': status == 401
              ? 'unauthorized'
              : 'account_closure_unavailable',
        }),
      );
      final session = sessionWith(api);
      await session.signIn('test@example.invalid', 'password');
      await expectLater(
        ApiAccountClosureRepository(
          session,
        ).close(scope, waiveBalance: true).result,
        throwsA(isA<ClosureException>()),
      );
      expect(
        api.requests.where((r) => r.path == 'me/account/close'),
        hasLength(1),
      );
      expect(
        api.requests.where((r) => r.path == 'auth/refresh'),
        hasLength(status == 401 ? 1 : 0),
      );
    });
  }
  test(
    'expired access refreshes once only after prehandler unauthorized',
    () async {
      var posts = 0;
      final api = closureFixture((r) async {
        if (r.path == 'auth/refresh') {
          return reply(200, tokens(accessB, login: false));
        }
        expect(r.data, {'waive_balance': true});
        return ++posts == 1
            ? reply(401, {'error': 'unauthorized'})
            : reply(200, receipt());
      });
      final session = sessionWith(api);
      await session.signIn('test@example.invalid', 'password');
      await ApiAccountClosureRepository(
        session,
      ).close(scope, waiveBalance: true).result;
      expect(posts, 2);
      expect(api.requests.where((r) => r.path == 'auth/refresh'), hasLength(1));
      expect(api.requests.last.headers['Authorization'], 'Bearer $accessB');
    },
  );
  for (final kind in ['timeout', 'json', 'unknown401']) {
    test('$kind never refreshes or resubmits closure', () async {
      final api = closureFixture((r) async {
        if (kind == 'timeout') {
          throw DioException(
            requestOptions: r,
            type: DioExceptionType.receiveTimeout,
          );
        }
        if (kind == 'unknown401') return reply(401, {'error': 'other'});
        return ResponseBody.fromString('{broken', 200);
      });
      final session = sessionWith(api);
      await session.signIn('test@example.invalid', 'password');
      await expectLater(
        ApiAccountClosureRepository(
          session,
        ).close(scope, waiveBalance: false).result,
        throwsA(isA<ClosureException>()),
      );
      expect(
        api.requests.where((r) => r.path == 'me/account/close'),
        hasLength(1),
      );
      expect(api.requests.where((r) => r.path == 'auth/refresh'), isEmpty);
    });
  }
  test(
    '401 refresh race preserves the subsequent authoritative blockers',
    () async {
      var attempts = 0;
      final api = closureFixture((r) async {
        if (r.path == 'auth/refresh') {
          return reply(200, tokens(accessB, login: false));
        }
        if (++attempts == 1) return reply(401, {'error': 'unauthorized'});
        return reply(409, {
          'error': 'account_closure_blocked',
          'blockers': [
            {'code': 'session_unsettled'},
            {'code': 'refund_open'},
          ],
        });
      });
      final session = sessionWith(api);
      await session.signIn('test@example.invalid', 'password');
      await expectLater(
        ApiAccountClosureRepository(
          session,
        ).close(scope, waiveBalance: false).result,
        throwsA(
          isA<ClosureBlocked>().having(
            (e) => e.blockers.map((b) => b.code).toList(),
            'fresh blockers',
            ['session_unsettled', 'refund_open'],
          ),
        ),
      );
      expect(attempts, 2);
      expect(session.account?.id, '7');
    },
  );
  for (final key in [
    'balance_vnd',
    'refundable_vnd',
    'non_refundable_vnd',
    'waived_vnd',
    'points_forfeited',
    'blockers',
  ]) {
    test('malformed preview $key cannot authorize closure', () async {
      final session = sessionWith(
        closureFixture((r) async => reply(200, {...preview(), key: null})),
      );
      await session.signIn('test@example.invalid', 'password');
      await expectLater(
        ApiAccountClosureRepository(session).preview(scope).result,
        throwsA(isA<ClosureException>()),
      );
    });
  }
  for (final bad in [null, false, 1, 'true']) {
    test('closed=$bad is never a successful receipt', () async {
      final session = sessionWith(
        closureFixture((r) async => reply(200, {...receipt(), 'closed': bad})),
      );
      await session.signIn('test@example.invalid', 'password');
      await expectLater(
        ApiAccountClosureRepository(
          session,
        ).close(scope, waiveBalance: false).result,
        throwsA(
          isA<ClosureException>().having((e) => e.unknown, 'unknown', true),
        ),
      );
    });
  }
  test('negative balance and unknown blocker fail closed', () async {
    final session = sessionWith(
      closureFixture(
        (r) async => reply(
          200,
          preview(
            balance: -1,
            blockers: [
              {'code': 'future'},
            ],
          ),
        ),
      ),
    );
    await session.signIn('test@example.invalid', 'password');
    final p = await ApiAccountClosureRepository(session).preview(scope).result;
    expect(p.canClose, false);
    expect(p.blockers.single.code, 'future');
  });
}
