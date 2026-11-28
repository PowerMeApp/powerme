import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/core/api/driver_api_session.dart';
import 'package:driver_app/features/stations/data/api_navigation_repository.dart';
import 'package:driver_app/features/stations/domain/station_navigation.dart';
import 'package:driver_app/features/stations/presentation/native_navigation_surface.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show config;
import 'navigation_controller_test.dart' show target;

const leaseId = '11111111-1111-4111-8111-111111111111';
const cap = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
Map<String, Object?> metadata({bool create = true}) => {
  'id': leaseId,
  if (create) 'token': cap,
  'destination': {'latitude': 10.866, 'longitude': 106.801},
  'expires_at': '2026-11-28T00:03:00Z',
  'renew_after_seconds': 60,
  'proxy_base_url': '/api/driver/v1/navigation-sessions/$leaseId/sdk/route/',
};
Future<DriverApiSession> login(DriverApiFixture f) async {
  final s = DriverApiSession(config, adapter: f);
  addTearDown(s.dispose);
  await s.signIn('test@example.invalid', 'fixture password');
  return s;
}

DriverApiFixture fixture(
  Future<ResponseBody> Function(RequestOptions) handler,
) => DriverApiFixture((r) async {
  if (r.path == 'auth/login') return reply(200, tokens(accessA));
  if (r.path == 'me') return reply(200, account(id: '7'));
  return handler(r);
});
void main() {
  test(
    'false consent is rejected by adapter and transport without HTTP',
    () async {
      final http = fixture(
        (r) async => throw StateError('No navigation request allowed'),
      );
      final session = await login(http);
      final repo = ApiNavigationRepository(session, config.baseUrl);
      final before = http.requests.length;
      await expectLater(
        repo.create(target, locationConsent: false).result,
        throwsA(isA<NavigationException>()),
      );
      expect(
        () => session.createNavigation(
          '7',
          vehicleId: '9',
          siteId: '31',
          includeVinFastOnly: false,
          locationConsent: false,
          cancel: CancelToken(),
        ),
        throwsA(anything),
      );
      expect(http.requests, hasLength(before));
    },
  );
  test(
    'unconfigured and credentials retain friendly non-retry failure category',
    () async {
      for (final reason in ['unconfigured', 'credentials']) {
        final http = fixture(
          (r) async =>
              reply(503, {'error': 'provider_unavailable', 'detail': reason}),
        );
        final repo = ApiNavigationRepository(await login(http), config.baseUrl);
        await expectLater(
          repo.create(target, locationConsent: true).result,
          throwsA(
            isA<NavigationException>().having(
              (e) => e.failure,
              'failure',
              reason == 'unconfigured'
                  ? NavigationFailure.unconfigured
                  : NavigationFailure.credentials,
            ),
          ),
        );
      }
    },
  );
  test(
    'create / renew refresh once / empty 204; no GPS or auth in SDK options',
    () async {
      var rejected = false;
      final http = fixture((r) async {
        if (r.path == 'auth/refresh') {
          expect(r.data, {'refresh_token': refreshA});
          return reply(200, tokens(accessB, login: false));
        }
        expect(r.queryParameters, isEmpty);
        if (r.path == 'navigation-sessions') {
          expect(r.method, 'POST');
          expect(r.data, {
            'vehicle_id': '9',
            'site_id': '31',
            'location_consent': true,
            'include_vinfast_only': false,
          });
          return reply(201, metadata());
        }
        expect(r.data, isNull);
        if (r.path.endsWith('/renew')) {
          if (!rejected) {
            rejected = true;
            return reply(401, {'error': 'unauthorized'});
          }
          expect(r.headers['Authorization'], 'Bearer $accessB');
          return reply(200, metadata(create: false));
        }
        expect(r.method, 'DELETE');
        return ResponseBody.fromString('', 204);
      });
      final repo = ApiNavigationRepository(await login(http), config.baseUrl);
      final created = await repo.create(target, locationConsent: true).result;
      final renewed = await repo.renew(target, created).result;
      expect(renewed.token, created.token);
      await repo.cancel(target, renewed);
      expect(
        http.requests.where((r) => r.path == 'auth/refresh'),
        hasLength(1),
      );
      final options = navigationOptions(
        created,
        target.station.location!,
        styleUrl: 'https://tiles.invalid/style.json',
        language: 'vi',
      ).toMap();
      expect(options['headers'], {'X-PowerMe-Navigation': cap});
      expect(options['apikey'], 'powerme-navigation');
      expect(
        options['baseUrl'],
        'https://fixture.invalid/api/driver/v1/navigation-sessions/$leaseId/sdk/route/',
      );
      expect(options['simulateRoute'], false);
      expect(options['longPressDestinationEnabled'], false);
      expect(options['mapStyleUrlDay'], options['mapStyle']);
      expect(options['language'], 'vi');
    },
  );
  test(
    'create and delete use normal401 refresh and retry exactly once',
    () async {
      for (final rejectedMethod in ['POST', 'DELETE']) {
        var reject = true;
        final http = fixture((r) async {
          if (r.path == 'auth/refresh') {
            return reply(200, tokens(accessB, login: false));
          }
          if (r.method == rejectedMethod && reject) {
            reject = false;
            return reply(401, {'error': 'unauthorized'});
          }
          return r.method == 'DELETE'
              ? ResponseBody.fromString('', 204)
              : reply(201, metadata());
        });
        final repo = ApiNavigationRepository(await login(http), config.baseUrl);
        final l = await repo.create(target, locationConsent: true).result;
        await repo.cancel(target, l);
        expect(
          http.requests.where((r) => r.path == 'auth/refresh'),
          hasLength(1),
        );
      }
    },
  );
  test(
    'malformed leases and foreign/token/query paths fail closed and revoke known id',
    () async {
      for (final change in <Map<String, Object?>>[
        {
          'proxy_base_url':
              'https://evil.invalid/api/driver/v1/navigation-sessions/$leaseId/sdk/route/',
        },
        {'proxy_base_url': '//evil.invalid/path'},
        {
          'proxy_base_url':
              '/api/driver/v1/navigation-sessions/$leaseId/sdk/route/?token=$cap',
        },
        {
          'proxy_base_url':
              '/api/driver/v1/navigation-sessions/$leaseId/sdk/route/$cap',
        },
        {'id': 'bad'},
        {'token': 'bad'},
        {'renew_after_seconds': 59},
        {
          'destination': {'latitude': 91, 'longitude': 106},
        },
        {'expires_at': 'bad'},
      ]) {
        final http = fixture(
          (r) async => r.method == 'DELETE'
              ? ResponseBody.fromString('', 204)
              : reply(201, {...metadata(), ...change}),
        );
        final repo = ApiNavigationRepository(await login(http), config.baseUrl);
        await expectLater(
          repo.create(target, locationConsent: true).result,
          throwsFormatException,
        );
        expect(
          http.requests.where((r) => r.method == 'DELETE'),
          hasLength(change.containsKey('id') ? 0 : 1),
        );
      }
    },
  );
  test(
    'renew destination/id/token changes are rejected by adapter/controller boundary',
    () async {
      final http = fixture(
        (r) async => r.path.endsWith('/renew')
            ? reply(200, {...metadata(create: false), 'token': cap})
            : reply(201, metadata()),
      );
      final repo = ApiNavigationRepository(await login(http), config.baseUrl);
      final l = await repo.create(target, locationConsent: true).result;
      await expectLater(repo.renew(target, l).result, throwsFormatException);
    },
  );
  test(
    'logout during create prevents adoption; canceled requests do not retry',
    () async {
      final pending = Completer<ResponseBody>();
      final http = fixture((r) => pending.future);
      final s = await login(http);
      final repo = ApiNavigationRepository(s, config.baseUrl);
      final op = repo.create(target, locationConsent: true);
      final check = expectLater(op.result, throwsA(anything));
      s.signOut();
      pending.complete(reply(201, metadata()));
      await check;
      expect(http.requests.where((r) => r.path == 'auth/refresh'), isEmpty);
    },
  );
}
