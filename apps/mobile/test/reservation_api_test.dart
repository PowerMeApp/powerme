import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/reservations/data/api_reservation_repository.dart';
import 'package:driver_app/features/reservations/domain/reservation.dart';
import 'package:driver_app/features/stations/domain/map_location.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';
import 'package:driver_app/features/stations/data/api_station_repository.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;
import 'reservation_test.dart' show bookingJson;
import 'driver_discovery_fixture.dart' as stations;

const scope = AuthScope(principalId: '7', generation: 1);
const origin = DiscoveryOrigin.device(MapLocation(10, 106));
ReservationTarget target({bool consent = true, AuthScope owner = scope}) =>
    ReservationTarget(
      vehicleId: '17',
      connectorId: '22',
      origin: origin,
      scope: owner,
      locationConsent: consent,
    );
Map<String, Object?> previewJson({bool eligible = true}) => {
  'eta_seconds': eligible ? 120 : 780,
  'buffer_minutes': 3,
  'hold_minutes': eligible ? 5 : 16,
  'eligible': eligible,
  'held_vnd': 20000,
  'late_cancel_fee_vnd': 10000,
  'no_show_fee_vnd': 20000,
  'free_cancel_grace_seconds': 60,
  'late_cancel_window_seconds': 300,
  'policy_version': 'eta-tariff-v1',
};
Map<String, Object?> created({bool unknown = false}) => {
  'reservation_no': 42,
  'status': 'active',
  'expires_at': '2026-12-04T04:10:00Z',
  'held_vnd': 20000,
  'outcome': unknown ? 'delivery_unknown' : 'accepted',
  'pin': '001234',
};
DriverApiFixture fixture(
  Future<ResponseBody> Function(RequestOptions) handler,
) => DriverApiFixture(
  (r) async => switch (r.path) {
    'auth/login' => reply(200, tokens(accessA)),
    'me' => reply(
      200,
      account(
        id: '7',
        vehicles: [ownVehicle(id: '17')],
      ),
    ),
    _ => handler(r),
  },
);

void main() {
  test(
    'main-branch ETA-only preview fails closed; complete policy preview decodes',
    () async {
      // The committed quote shape omits all six booking policy fields.
      final legacy = <String, Object?>{
        'eta_seconds': 120,
        'buffer_minutes': 3,
        'hold_minutes': 5,
        'eligible': true,
      };
      expect(() => decodeReservationPreview(legacy), throwsFormatException);
      var includePolicy = false;
      final api = fixture(
        (r) async => reply(200, includePolicy ? previewJson() : legacy),
      );
      final session = sessionWith(api);
      await session.signIn('a@example.invalid', 'password');
      final repo = ApiReservationRepository(session);
      await expectLater(
        repo.preview(scope, target()).result,
        throwsA(
          isA<ReservationFailure>()
              .having((e) => e.code, 'code', 'invalid_response')
              .having((e) => e.uncertain, 'uncertain', false),
        ),
      );
      includePolicy = true;
      final preview = await repo.preview(scope, target()).result;
      expect(preview.eligible, true);
      expect(preview.heldVnd, 20000);
      expect(preview.lateCancelFeeVnd, 10000);
      expect(preview.noShowFeeVnd, 20000);
      expect(preview.freeCancelGraceSeconds, 60);
      expect(preview.lateCancelWindowSeconds, 300);
      expect(preview.policyVersion, 'eta-tariff-v1');
      expect(
        api.requests.where((r) => r.path == 'reservations/preview'),
        hasLength(2),
      );
      expect(api.requests.where((r) => r.path == 'reservations'), isEmpty);
    },
  );
  for (final code in [201, 202]) {
    test('$code creation preserves leading-zero PIN and outcome', () async {
      final api = fixture(
        (r) async => reply(code, created(unknown: code == 202)),
      );
      final session = sessionWith(api);
      await session.signIn('a@example.invalid', 'password');
      final result = await ApiReservationRepository(
        session,
      ).create(scope, target()).result;
      expect(result.pin, '001234');
      expect(result.outcome, code == 201 ? 'accepted' : 'delivery_unknown');
      final request = api.requests.last;
      expect(request.headers['Idempotency-Key'], isNull);
      expect(request.data, {
        'vehicle_id': '17',
        'connector_id': '22',
        'latitude': 10.0,
        'longitude': 106.0,
        'location_consent': true,
      });
    });
  }
  test(
    'only explicit pre-handler unauthorized refreshes and replays once',
    () async {
      var posts = 0;
      final api = fixture((r) async {
        if (r.path == 'auth/refresh') {
          return reply(200, tokens(accessB, login: false));
        }
        posts++;
        return posts == 1
            ? reply(401, {'error': 'unauthorized'})
            : reply(201, created());
      });
      final session = sessionWith(api);
      await session.signIn('a@example.invalid', 'password');
      expect(
        (await ApiReservationRepository(
          session,
        ).create(scope, target()).result).pin,
        '001234',
      );
      expect(posts, 2);
      expect(api.requests.where((r) => r.path == 'auth/refresh'), hasLength(1));
    },
  );
  for (final kind in ['timeout', '500', 'malformed']) {
    test('$kind never retries a POST', () async {
      final api = fixture((r) async {
        if (kind == 'timeout') {
          throw DioException(
            requestOptions: r,
            type: DioExceptionType.receiveTimeout,
          );
        }
        if (kind == '500') return reply(500, {'error': 'internal_error'});
        return reply(201, {'invalid': true});
      });
      final session = sessionWith(api);
      await session.signIn('a@example.invalid', 'password');
      await expectLater(
        ApiReservationRepository(session).create(scope, target()).result,
        throwsA(
          isA<ReservationFailure>().having(
            (e) => e.uncertain,
            'uncertain',
            true,
          ),
        ),
      );
      expect(api.requests.where((r) => r.path == 'reservations'), hasLength(1));
    });
  }
  test(
    'pre-create route failure is retryable; over-limit preview stays valid',
    () async {
      final api = fixture(
        (r) async => r.path.endsWith('preview')
            ? reply(200, previewJson(eligible: false))
            : reply(503, {'error': 'eta_unavailable'}),
      );
      final session = sessionWith(api);
      await session.signIn('a@example.invalid', 'password');
      final repo = ApiReservationRepository(session);
      final p = await repo.preview(scope, target()).result;
      expect(p.eligible, false);
      expect(p.holdMinutes, 16);
      await expectLater(
        repo.create(scope, target()).result,
        throwsA(
          isA<ReservationFailure>().having(
            (e) => e.uncertain,
            'uncertain',
            false,
          ),
        ),
      );
    },
  );
  test('denied consent and wrong target scope send no coordinates', () async {
    final api = fixture((r) async => throw StateError('No request allowed'));
    final session = sessionWith(api);
    await session.signIn('a@example.invalid', 'password');
    final repo = ApiReservationRepository(session);
    final baseline = api.requests.length;
    expect(
      () => repo.preview(scope, target(consent: false)),
      throwsA(isA<ReservationFailure>()),
    );
    expect(
      () => repo.create(
        scope,
        target(owner: const AuthScope(principalId: '8', generation: 1)),
      ),
      throwsA(isA<ReservationFailure>()),
    );
    expect(api.requests.length, baseline);
  });
  test(
    'cancel 202 action summary is bodyless and detail/filter pages use exact routes',
    () async {
      final api = fixture((r) async {
        if (r.path.endsWith('/cancel')) {
          expect(r.data, isNull);
          return reply(202, {'outcome': 'accepted'});
        }
        if (r.path == 'reservations/42') return reply(200, bookingJson());
        return reply(200, {
          'items': [],
          'total': 0,
          'page': r.queryParameters['page'],
          'page_size': r.queryParameters['page_size'],
        });
      });
      final session = sessionWith(api);
      await session.signIn('a@example.invalid', 'password');
      final repo = ApiReservationRepository(session);
      await repo.cancel(scope, '42').result;
      await repo.detail(scope, '42').result;
      await repo
          .list(
            scope,
            const ReservationFilter(
              status: 'active',
              siteId: '3',
              vehicleId: '17',
              dateFrom: '2026-12-01',
              dateTo: '2026-12-04',
            ),
            2,
          )
          .result;
      expect(api.requests.last.queryParameters, {
        'status': 'active',
        'site_id': '3',
        'vehicle_id': '17',
        'date_from': '2026-12-01',
        'date_to': '2026-12-04',
        'page': 2,
        'page_size': 20,
      });
      for (final kind in ReservationCollection.values) {
        await repo.collection(scope, '42', kind, {
          'page': 1,
          'page_size': 10,
          'type': 'anything',
        }).result;
      }
      expect(api.requests.any((r) => r.path.endsWith('/actions')), false);
    },
  );
  test(
    'price and nearest sorting are server queries; speed is independent and All omits it',
    () async {
      final api = fixture(
        (r) async => reply(200, stations.page([], pageSize: 20)),
      );
      final session = sessionWith(api);
      await session.signIn('a@example.invalid', 'password');
      final repo = ApiStationRepository(session, '17');
      for (final sort in StationSearchSort.values) {
        await repo.search(
          '17',
          (
            text: '',
            page: 1,
            availability: SearchAvailability.all,
            sort: sort,
            chargingSpeed: ChargingSpeed.ultraFast,
          ),
          origin: origin,
          shareOriginWithPowerMe: true,
          consentToRoute: sort == StationSearchSort.nearest,
        );
        final q = api.requests.last.queryParameters;
        expect(q['charging_speed'], 'ultra_fast');
        expect(q['sort'], switch (sort) {
          StationSearchSort.all => null,
          StationSearchSort.price => 'price',
          StationSearchSort.nearest => 'smart',
        });
        expect(q.containsKey('soc_percent'), false);
      }
      await repo.search('17', initialStationSearch);
      expect(
        api.requests.last.queryParameters.containsKey('charging_speed'),
        false,
      );
    },
  );
}
