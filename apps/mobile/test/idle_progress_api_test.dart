// T250 reads the optional live idle fields without changing existing progress values.
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/charging/data/api_charge_session_repository.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;
import 't146_session_fixture.dart';

const scope = AuthScope(principalId: '7', generation: 1);

void main() {
  test('progress with idle and notices still decodes', () async {
    final http = DriverApiFixture(
      (r) async => switch (r.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account(id: '7')),
        'sessions/78/progress' => reply(200, {
          ...externalProgress(origin: 'app_qr'),
          'idle': {
            'state': 'accruing',
            'server_time': '2026-12-10T02:50:00.000Z',
            'provisional': true,
            'suspended_at': '2026-12-10T02:00:00.000Z',
            'counts_from': '2026-12-10T02:30:00.000Z',
            'fee_starts_at': '2026-12-10T02:40:00.000Z',
            'minutes': 20,
            'amount_vnd': 10000,
            'rate_vnd_per_minute': 1000,
            'next_rate_at': '2026-12-10T03:30:00.000Z',
            'next_rate_vnd_per_minute': 2000,
            'cap_vnd': 1000000,
            'cap_at': '2026-12-10T07:58:00.000Z',
            'ended_at': null,
            'end_reason': null,
          },
          'notices': [
            {
              'key': 'charging_ended@2026-12-10T02:30:00.000Z',
              'kind': 'charging_ended',
              'at': '2026-12-10T02:30:00.000Z',
              'idle_fee_applies': true,
            },
            {
              'key': 'idle_fee_started@2026-12-10T02:40:00.000Z',
              'kind': 'idle_fee_started',
              'at': '2026-12-10T02:40:00.000Z',
              'rate_vnd_per_minute': 1000,
            },
          ],
        }),
        _ => throw StateError('Unexpected request ${r.path}'),
      },
    );
    final session = sessionWith(http);
    await session.signIn('test@example.invalid', 'password');
    final progress = await ApiChargeSessionRepository(
      session,
    ).progress((scope: scope, id: '78')).result;
    expect(progress.canStop, true);
    expect(progress.consumedWh, 1200);
    expect(progress.idle!.amountVnd, 10000);
    expect(progress.idle!.nextRateVndPerMinute, 2000);
    expect(progress.notices.last.kind, 'idle_fee_started');
  });
}
