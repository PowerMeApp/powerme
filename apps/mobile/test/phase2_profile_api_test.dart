import 'dart:async';
import 'package:dio/dio.dart';
import 'package:driver_app/core/api/driver_api_exception.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/auth/data/api_auth_repository.dart';
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/features/profile/data/api_profile_repository.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/profile/domain/profile_input.dart';
import 'package:driver_app/features/profile/domain/profile_repository.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;

Map<String, Object?> personal({
  String id = '7',
  String name = 'Original',
  String? phone = '+84912345678',
}) => {
  'user_id': id,
  'full_name': name,
  'email': 'test@example.invalid',
  'phone_number': phone,
};

DriverApiFixture fixture(
  Future<ResponseBody> Function(RequestOptions) handler,
) => DriverApiFixture(
  (r) async => switch (r.path) {
    'auth/login' => reply(200, tokens(accessA)),
    'me' => reply(200, account(id: '7', name: 'Original')),
    _ => handler(r),
  },
);

void main() {
  for (final malformed in [false, true]) {
    test(
      'profile read failure is retryable, write remains uncertain malformed=$malformed',
      () async {
        final api = fixture((r) async {
          if (malformed) return reply(200, {'full_name': 12});
          throw DioException(
            requestOptions: r,
            type: DioExceptionType.connectionError,
          );
        });
        final session = sessionWith(api);
        await session.signIn('test@example.invalid', 'password');
        final repo = ApiProfileRepository(session);
        await expectLater(
          repo.loadPersonalProfile(),
          throwsA(
            isA<ProfileException>().having(
              (e) => e.failure,
              'failure',
              malformed
                  ? ProfileFailure.invalidData
                  : ProfileFailure.loadFailed,
            ),
          ),
        );
        await expectLater(
          repo.updatePersonalProfile('Changed', ''),
          throwsA(
            isA<ProfileException>().having(
              (e) => e.failure,
              'failure',
              ProfileFailure.mutationUnconfirmed,
            ),
          ),
        );
      },
    );
  }
  test('name bounds count code points and reject controls', () {
    for (final value in [
      '',
      '   ',
      'a' * 101,
      'a\nb',
      'a\u007fb',
      '😀' * 101,
    ]) {
      expect(isProfileNameInput(value), isFalse, reason: 'invalid name');
    }
    for (final value in [' A ', 'a' * 100, '😀' * 100]) {
      expect(isProfileNameInput(value), isTrue);
    }
  });
  test('phone follows BE-30 normalization, length and optional removal', () {
    for (final raw in [
      '0912 345 678',
      '84912345678',
      '+84 0912-345-678',
      '0912.345.678',
    ]) {
      expect(profilePhoneNumber(raw), '+84912345678');
    }
    expect(profilePhoneNumber('+1 (415) 555-0123'), '+14155550123');
    expect(profilePhoneNumber('  '), isNull);
    for (final bad in [
      '912345678',
      '+084912345678',
      '0912abc678',
      ' ' * 25 + '0912345678',
    ]) {
      expect(profilePhoneNumber(bad), isNull);
    }
  });
  test(
    'GET/PATCH profile preserves vehicles/language and sends only changed fields',
    () async {
      var server = personal();
      final api = fixture((r) async {
        expect(r.path, 'me/profile');
        expect(r.headers['Authorization'], 'Bearer $accessA');
        if (r.method == 'PATCH') {
          final fields = r.data as Map;
          expect(fields.containsKey('email'), isFalse);
          server = {...server, ...fields};
        } else {
          expect(r.data, isNull);
        }
        return reply(200, server);
      });
      final session = sessionWith(api);
      await session.signIn('test@example.invalid', 'password');
      final repo = ApiProfileRepository(session);
      repo.selectLanguage(AppLanguage.english);
      final loaded = await repo.loadPersonalProfile();
      expect(loaded.email, 'test@example.invalid');
      expect(loaded.phoneNumber, '+84912345678');
      final saved = await repo.updatePersonalProfile(
        '  New name  ',
        '0912 345 678',
      );
      expect(api.requests.last.data, {'full_name': 'New name'});
      expect(saved.displayName, 'New name');
      expect(saved.vehicles.single.id, loaded.vehicles.single.id);
      expect(saved.selectedVehicleId, loaded.selectedVehicleId);
      expect(saved.language, AppLanguage.english);
      final removed = await repo.updatePersonalProfile('New name', '');
      expect(api.requests.last.data, {'phone_number': null});
      expect(removed.phoneNumber, isNull);
      final count = api.requests.length;
      await repo.updatePersonalProfile(' New name ', '');
      expect(api.requests.length, count);
      await repo.refresh();
      expect(repo.read().email, loaded.email);
      expect(repo.read().phoneNumber, isNull);
    },
  );
  test('invalid name/phone sends no mutation; 409 is atomic', () async {
    final api = fixture(
      (r) async => r.method == 'GET'
          ? reply(200, personal())
          : reply(409, {'error': 'phone_taken'}),
    );
    final session = sessionWith(api);
    await session.signIn('test@example.invalid', 'password');
    final repo = ApiProfileRepository(session);
    final old = await repo.loadPersonalProfile();
    for (final (name, phone) in [('', ''), ('a' * 101, ''), ('Valid', '123')]) {
      expect(
        () => repo.updatePersonalProfile(name, phone),
        throwsA(isA<ProfileException>()),
      );
    }
    expect(api.requests.where((r) => r.method == 'PATCH'), isEmpty);
    await expectLater(
      repo.updatePersonalProfile('New', '+14155550123'),
      throwsA(
        isA<ProfileException>().having(
          (e) => e.failure,
          'failure',
          ProfileFailure.phoneTaken,
        ),
      ),
    );
    expect(api.requests.last.data, {
      'full_name': 'New',
      'phone_number': '+14155550123',
    });
    expect(repo.read(), same(old));
  });
  for (final status in [204, 401, 0]) {
    test(
      'device logout $status has refresh body, no bearer and always clears locally',
      () async {
        final api = fixture((r) async {
          expect(r.path, 'auth/logout');
          expect(r.method, 'POST');
          expect(r.headers['Authorization'], isNull);
          expect(r.data, {'refresh_token': refreshA});
          if (status == 0) {
            throw DioException(
              requestOptions: r,
              type: DioExceptionType.connectionError,
            );
          }
          return status == 204
              ? ResponseBody.fromString('', 204)
              : reply(401, {'error': 'invalid_refresh_token'});
        });
        final session = sessionWith(api);
        await session.signIn('test@example.invalid', 'password');
        await session.logout();
        expect(session.account, isNull);
        await expectLater(
          session.refreshAccount(),
          throwsA(isA<DriverApiException>()),
        );
        expect(api.requests.where((r) => r.path == 'auth/refresh'), isEmpty);
      },
    );
  }
  test('internal authenticate/signOut/dispose do not send logout', () async {
    final api = fixture((_) async => throw StateError('No logout expected'));
    final session = sessionWith(api);
    await session.signIn('test@example.invalid', 'password');
    await session.signIn('test@example.invalid', 'password');
    session.signOut();
    session.dispose();
    expect(api.requests.map((r) => r.path), [
      'auth/login',
      'me',
      'auth/login',
      'me',
    ]);
  });
  for (final path in [
    'auth/logout',
    'me/logout-all',
    'me/profile',
    'read-profile',
  ]) {
    test(
      'delayed $path cannot clear or update a newer same-principal login',
      () async {
        final gate = Completer<ResponseBody>();
        final started = Completer<void>();
        final api = fixture((r) async {
          started.complete();
          return gate.future;
        });
        final session = sessionWith(api);
        await session.signIn('test@example.invalid', 'password');
        final old =
            (path == 'auth/logout'
                    ? session.logout()
                    : path == 'me/logout-all'
                    ? session.logoutAll()
                    : path == 'read-profile'
                    ? session.readProfile()
                    : session.updateProfile({'full_name': 'Old late name'}))
                .then<Object?>((_) => null, onError: (Object e) => e);
        await started.future;
        session.signOut();
        await session.signIn('test@example.invalid', 'password');
        gate.complete(
          path == 'me/profile' || path == 'read-profile'
              ? reply(200, personal(name: 'Old late name'))
              : ResponseBody.fromString('', 204),
        );
        await old;
        expect(session.account?.id, '7');
        expect(session.account?.fullName, 'Original');
      },
    );
  }
  test(
    'profile 401 shares one refresh with concurrent read and sends same PATCH',
    () async {
      final refresh = Completer<ResponseBody>();
      var renews = 0;
      var bootstrap = 0;
      final api = DriverApiFixture((r) async {
        if (r.path == 'auth/login') return reply(200, tokens(accessA));
        if (r.path == 'auth/refresh') {
          renews++;
          return refresh.future;
        }
        if (r.path == 'me' && r.headers['Authorization'] == 'Bearer $accessA') {
          // Bootstrap is the only successful original-token read.
          if (bootstrap++ == 0) return reply(200, account(id: '7'));
        }
        if (r.headers['Authorization'] == 'Bearer $accessA') {
          return reply(401, {'error': 'unauthorized'});
        }
        if (r.path == 'me') return reply(200, account(id: '7'));
        return reply(200, personal(name: 'Refreshed'));
      });
      final session = sessionWith(api);
      await session.signIn('test@example.invalid', 'password');
      final write = session.updateProfile({'full_name': 'Refreshed'});
      final read = session.refreshAccount();
      await Future<void>.delayed(const Duration(milliseconds: 10));
      refresh.complete(reply(200, tokens(accessB, login: false)));
      await Future.wait([write, read]);
      expect(renews, 1);
      final patches = api.requests
          .where((r) => r.path == 'me/profile')
          .toList();
      expect(patches, hasLength(2));
      expect(patches[0].data, patches[1].data);
    },
  );
  for (final status in [204, 503, 401]) {
    test(
      'logout-all $status uses bearer without body and 401 refresh policy',
      () async {
        var calls = 0;
        final api = fixture((r) async {
          if (r.path == 'auth/refresh') {
            return reply(200, tokens(accessB, login: false));
          }
          expect(r.path, 'me/logout-all');
          expect(r.method, 'POST');
          expect(r.data, isNull);
          calls++;
          expect(
            r.headers['Authorization'],
            'Bearer ${calls == 1 ? accessA : accessB}',
          );
          return status == 204
              ? ResponseBody.fromString('', 204)
              : reply(status, {'error': 'unauthorized'});
        });
        final session = sessionWith(api);
        await session.signIn('test@example.invalid', 'password');
        if (status == 204) {
          await session.logoutAll();
        } else {
          await expectLater(
            session.logoutAll(),
            throwsA(isA<DriverApiException>()),
          );
        }
        expect(session.account == null, status != 503);
        expect(calls, status == 401 ? 2 : 1);
      },
    );
  }
  test(
    'logout-all retries once with renewed bearer then clears on 204',
    () async {
      var attempts = 0;
      final api = fixture((r) async {
        if (r.path == 'auth/refresh') {
          return reply(200, tokens(accessB, login: false));
        }
        expect(r.path, 'me/logout-all');
        expect(r.data, isNull);
        if (++attempts == 1) return reply(401, {'error': 'unauthorized'});
        expect(r.headers['Authorization'], 'Bearer $accessB');
        return ResponseBody.fromString('', 204);
      });
      final session = sessionWith(api);
      await session.signIn('test@example.invalid', 'password');
      await session.logoutAll();
      expect(session.account, isNull);
      expect(attempts, 2);
      expect(api.requests.where((r) => r.path == 'auth/refresh'), hasLength(1));
    },
  );
  test(
    'personal reload recovers uncertain vehicles through full me before unlocking',
    () async {
      final api = fixture(
        (r) async => r.path == 'me/profile'
            ? reply(200, personal())
            : reply(503, {'error': 'unavailable'}),
      );
      final session = sessionWith(api);
      final container = ProviderContainer(
        overrides: [
          authRepositoryProvider.overrideWithValue(
            ApiAuthRepository(session, consentVersion: null),
          ),
          profileRepositoryProvider.overrideWithValue(
            ApiProfileRepository(session),
          ),
        ],
      );
      addTearDown(container.dispose);
      container.read(authControllerProvider);
      while (container.read(authControllerProvider).restoring) {
        await Future<void>.delayed(Duration.zero);
      }
      await container
          .read(authControllerProvider.notifier)
          .signIn('test@example.invalid', 'password');
      final controller = container.read(profileControllerProvider.notifier);
      expect(await controller.removeVehicle('9'), isFalse);
      expect(container.read(profileControllerProvider).canChange, isFalse);
      expect(await controller.loadPersonalProfile(), isTrue);
      expect(api.requests.map((r) => r.path), [
        'auth/login',
        'me',
        'vehicles/9',
        'me',
        'me/profile',
      ]);
      expect(container.read(profileControllerProvider).canChange, isTrue);
    },
  );
  test(
    'logout controller deduplicates, preserves replacement scope and clears scoped profile',
    () async {
      final gate = Completer<ResponseBody>();
      final started = Completer<void>();
      final api = fixture((r) async {
        started.complete();
        return gate.future;
      });
      final session = sessionWith(api);
      final container = ProviderContainer(
        overrides: [
          authRepositoryProvider.overrideWithValue(
            ApiAuthRepository(session, consentVersion: null),
          ),
          profileRepositoryProvider.overrideWithValue(
            ApiProfileRepository(session),
          ),
        ],
      );
      addTearDown(container.dispose);
      container.read(authControllerProvider);
      while (container.read(authControllerProvider).restoring) {
        await Future<void>.delayed(Duration.zero);
      }
      final auth = container.read(authControllerProvider.notifier);
      await auth.signIn('test@example.invalid', 'password');
      final scope = container.read(authControllerProvider).scope!;
      final logout = auth.logout(scope);
      await started.future;
      expect(await auth.logout(scope), isFalse);
      auth.signOut();
      await auth.signIn('test@example.invalid', 'password');
      final next = container.read(authControllerProvider).scope;
      gate.complete(ResponseBody.fromString('', 204));
      expect(await logout, isFalse);
      expect(container.read(authControllerProvider).scope, same(next));
      auth.signOut();
      await container.pump();
      expect(
        container.read(profileControllerProvider).profile.displayName,
        isEmpty,
      );
    },
  );
}
