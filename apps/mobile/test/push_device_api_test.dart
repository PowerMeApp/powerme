import 'dart:io';
import 'package:flutter/foundation.dart';
import 'dart:async';
import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/core/api/driver_api_session.dart';
import 'package:driver_app/core/api/driver_api_exception.dart';
import 'package:driver_app/features/charging/data/api_push_device_repository.dart';
import 'package:driver_app/features/charging/data/firebase_push_messaging.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'support/push_notifications_fakes.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('Android theme on a host never starts the native Firebase gateway', () {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    final messaging = nativePushMessaging();
    addTearDown(() => messaging?.dispose());
    expect(
      messaging,
      Platform.isAndroid ? isA<FirebasePushMessaging>() : isNull,
    );
  });

  test(
    'FID PUT exact body, same-FID reopen, bodyless DELETE and protected one-time refresh',
    () async {
      var writes = 0;
      final fixture = DriverApiFixture((request) async {
        if (request.path == 'auth/login' || request.path == 'auth/refresh') {
          return reply(
            200,
            tokens(
              request.path == 'auth/login' ? accessA : accessB,
              login: request.path == 'auth/login',
            ),
          );
        }
        if (request.path == 'me') return reply(200, account(id: '7'));
        expect(request.path, 'me/push-device');
        expect(request.queryParameters, isEmpty);
        expect(request.headers['Idempotency-Key'], isNull);
        if (request.method == 'PUT') {
          expect(request.data, {
            'registration_kind': 'fid',
            'registration_id': 'fixture-fid-0001',
            'platform': 'android',
          });
          if (writes++ == 0) return reply(401, {'error': 'unauthorized'});
        } else {
          expect(request.method, 'DELETE');
          expect(request.data, isNull);
        }
        return reply(204, {});
      });
      final session = DriverApiSession(
        ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        adapter: fixture,
      );
      addTearDown(session.dispose);
      await session.signIn('fixture@example.invalid', 'fixture');
      final repository = ApiPushDeviceRepository(session);
      await repository.put(ownerA, 'fixture-fid-0001').result;
      await repository.put(ownerA, 'fixture-fid-0001').result;
      await repository.delete(ownerA).result;
      expect(writes, 3);
      expect(fixture.requests.where((r) => r.path == 'auth/refresh').length, 1);
      expect(fixture.requests.last.headers['Authorization'], 'Bearer $accessB');
      final count = fixture.requests.length;
      await expectLater(
        repository.put(ownerB, 'fixture-fid-0001').result,
        throwsA(isA<DriverApiException>()),
      );
      await expectLater(
        repository.put(ownerA, 'bad fid').result,
        throwsA(isA<DriverApiException>()),
      );
      expect(fixture.requests.length, count);
    },
  );
  test(
    'logout cancels pending registration and a late response cannot survive owner change',
    () async {
      final gate = Completer<dynamic>();
      final fixture = DriverApiFixture((r) async {
        if (r.path == 'auth/login') return reply(200, tokens(accessA));
        if (r.path == 'me') return reply(200, account(id: '7'));
        return await gate.future;
      });
      final session = DriverApiSession(
        ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        adapter: fixture,
      );
      addTearDown(session.dispose);
      await session.signIn('fixture@example.invalid', 'fixture');
      final operation = ApiPushDeviceRepository(
        session,
      ).put(ownerA, 'fixture-fid-0001');
      final error = expectLater(
        operation.result,
        throwsA(isA<DriverApiException>()),
      );
      await flush();
      session.signOut();
      expect(fixture.requests.last.cancelToken!.isCancelled, isTrue);
      gate.complete(reply(204, {}));
      await error;
    },
  );
  test(
    'native channel-blocked setting and persistent dedup bridge expose no SDK credentials',
    () async {
      const channel = MethodChannel('powerme/session_completion');
      final calls = <MethodCall>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls.add(call);
            if (call.method == 'pushSettings') {
              return {'enabled': true, 'authorized': false};
            }
            if (call.method == 'claimNotice') return true;
            return null;
          });
      addTearDown(
        () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(channel, null),
      );
      final messaging = FirebasePushMessaging();
      addTearDown(messaging.dispose);
      expect(await messaging.settings(), (enabled: true, authorized: false));
      await messaging.setEnabled(false);
      final event = notice(episode: '2026-12-03T05:00:00Z');
      expect(await const NativeSessionNoticeLedger().claim('7', event), isTrue);
      expect(calls.last.arguments, {
        'account': '7',
        'session': '78',
        'kind': 'charging_ended',
        'key': 'charging_ended@2026-12-03T05:00:00.000Z',
        'notice': 'charging_ended@2026-12-03T05:30:00.000Z',
      });
      expect(calls.map((c) => c.method), [
        'pushSettings',
        'setPushEnabled',
        'claimNotice',
      ]);
    },
  );
}
