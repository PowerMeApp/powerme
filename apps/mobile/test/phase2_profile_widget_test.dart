import 'dart:async';
import 'package:dio/dio.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'phase1_refund_rfid_test.dart' as phase;
import 'phase2_profile_api_test.dart' show personal;

void main() {
  WidgetController.hitTestWarningShouldBeFatal = true;
  for (final (language, width, scale) in [
    (AppLanguage.vietnamese, 390.0, 1.0),
    (AppLanguage.english, 320.0, 2.0),
  ]) {
    testWidgets('profile read validation/409 draft/back $language', (
      tester,
    ) async {
      phase.layout(tester, width, scale);
      final gate = Completer<ResponseBody>();
      var attempts = 0;
      final api = phase.fixture((r) async {
        expect(r.path, 'me/profile');
        if (r.method == 'PATCH') {
          attempts++;
          return gate.future;
        }
        return reply(200, personal(name: 'Tài xế kiểm thử'));
      });
      await phase.signIn(tester, api, language);
      await phase.tap(tester, 'nav-account');
      await phase.tap(tester, 'edit-profile');
      expect(find.text('test@example.invalid'), findsOneWidget);
      expect(find.byType(TextFormField), findsNWidgets(2));
      final name = find.byKey(const Key('profile-name'));
      final phone = find.byKey(const Key('profile-phone'));
      await tester.enterText(name, ' ');
      await tap(tester, 'profile-save');
      expect(attempts, 0);
      await tester.ensureVisible(name);
      await tester.enterText(name, ' New draft ');
      await tester.ensureVisible(phone);
      await tester.enterText(phone, '123');
      await tap(tester, 'profile-save');
      expect(attempts, 0);
      await tester.ensureVisible(phone);
      await tester.enterText(phone, '+1 (415) 555-0123');
      await tester.pumpAndSettle();
      await phase.visible(tester, 'profile-save');
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('profile-save')));
      await tester.tap(find.byKey(const Key('profile-save')));
      await tester.pumpAndSettle();
      expect(attempts, 1);
      expect(
        tester
            .widget<FilledButton>(find.byKey(const Key('profile-save')))
            .onPressed,
        isNull,
      );
      gate.complete(reply(409, {'error': 'phone_taken'}));
      await tester.pumpAndSettle();
      expect(
        tester.widget<TextFormField>(name).controller!.text,
        ' New draft ',
      );
      expect(
        tester.widget<TextFormField>(phone).controller!.text,
        '+1 (415) 555-0123',
      );
      expect(
        find.textContaining(
          language == AppLanguage.english
              ? 'No changes were saved'
              : 'Chưa có thay đổi nào',
        ),
        findsOneWidget,
      );
      final container = phase.container(tester);
      expect(container.read(profileControllerProvider).failure, isNull);
      expect(
        container.read(profileControllerProvider).profile.displayName,
        'Tài xế kiểm thử',
      );
      container.read(routerProvider).pop();
      await tester.pumpAndSettle();
      expect(find.textContaining('No changes were saved'), findsNothing);
      expect(find.textContaining('Chưa có thay đổi nào'), findsNothing);
      expect(container.read(profileControllerProvider).failure, isNull);
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets(
    'read failure stays local; retry preserves a draft after an uncertain save',
    (tester) async {
      phase.layout(tester, 390, 1);
      var readingFailed = true;
      var saved = false;
      final api = phase.fixture((r) async {
        expect(r.path, 'me/profile');
        if (r.method == 'PATCH') {
          saved = true;
          throw DioException(
            requestOptions: r,
            type: DioExceptionType.connectionError,
          );
        }
        return readingFailed
            ? reply(503, {'error': 'unavailable'})
            : reply(
                200,
                personal(name: saved ? 'Server accepted' : 'Original'),
              );
      });
      await phase.signIn(tester, api, AppLanguage.vietnamese);
      await phase.tap(tester, 'nav-account');
      await phase.tap(tester, 'edit-profile');
      final container = phase.container(tester);
      expect(container.read(profileControllerProvider).failure, isNull);
      expect(
        tester
            .widget<FilledButton>(find.byKey(const Key('profile-save')))
            .onPressed,
        isNull,
      );
      readingFailed = false;
      await phase.tap(tester, 'profile-reload');
      await tester.enterText(
        find.byKey(const Key('profile-name')),
        ' Keep this draft ',
      );
      await tap(tester, 'profile-save');
      expect(
        container.read(profileControllerProvider).failure?.needsRefresh,
        isTrue,
      );
      readingFailed = true;
      await phase.tap(tester, 'profile-reload');
      expect(
        container.read(profileControllerProvider).failure?.needsRefresh,
        isTrue,
      );
      expect(container.read(profileControllerProvider).canChange, isFalse);
      readingFailed = false;
      await phase.tap(tester, 'profile-reload');
      expect(
        tester
            .widget<TextFormField>(find.byKey(const Key('profile-name')))
            .controller!
            .text,
        ' Keep this draft ',
      );
      expect(container.read(profileControllerProvider).failure, isNull);
      expect(
        container.read(profileControllerProvider).profile.displayName,
        'Server accepted',
      );
      expect(api.requests.where((r) => r.method == 'PATCH'), hasLength(1));
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'confirmed save uses server result, preserves vehicle and English',
    (tester) async {
      phase.layout(tester, 390, 1);
      final api = phase.fixture(
        (r) async => reply(
          200,
          personal(name: r.method == 'PATCH' ? 'Server confirmed' : 'Original'),
        ),
      );
      await phase.signIn(tester, api, AppLanguage.english);
      final container = phase.container(tester);
      final previous = container.read(profileControllerProvider).profile;
      await phase.tap(tester, 'nav-account');
      await phase.tap(tester, 'edit-profile');
      await tester.enterText(find.byKey(const Key('profile-name')), ' Draft ');
      await tap(tester, 'profile-save');
      final next = container.read(profileControllerProvider).profile;
      expect(next.displayName, 'Server confirmed');
      expect(next.language, AppLanguage.english);
      expect(next.vehicles.single.id, previous.vehicles.single.id);
      expect(next.selectedVehicleId, previous.selectedVehicleId);
      expect(
        container.read(routerProvider).routeInformationProvider.value.uri.path,
        '/profile',
      );
      expect(api.requests.last.data, {'full_name': 'Draft'});
      expect(tester.takeException(), isNull);
    },
  );
  for (final status in [204, 401, 0]) {
    testWidgets(
      'confirmed device logout $status clears auth and profile scope',
      (tester) async {
        phase.layout(tester, 390, 1);
        final api = phase.fixture((r) async {
          expect(r.path, 'auth/logout');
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
        await phase.signIn(tester, api, AppLanguage.vietnamese);
        final container = phase.container(tester);
        await phase.tap(tester, 'nav-account');
        await phase.tap(tester, 'logout');
        await phase.tap(tester, 'logout-device-option');
        await phase.tap(tester, 'confirm-logout');
        expect(container.read(authControllerProvider).scope, isNull);
        expect(
          container.read(profileControllerProvider).profile.vehicles,
          isEmpty,
        );
        expect(find.byKey(const Key('auth-email')), findsOneWidget);
        expect(
          api.requests.where((r) => r.path == 'auth/logout'),
          hasLength(1),
        );
      },
    );
  }
  testWidgets(
    'logout-all cancel/failure/retry/success uses explicit confirmation',
    (tester) async {
      phase.layout(tester, 390, 1);
      var succeed = false;
      final api = phase.fixture((r) async {
        expect(r.path, 'me/logout-all');
        return succeed
            ? ResponseBody.fromString('', 204)
            : reply(503, {'error': 'unavailable'});
      });
      await phase.signIn(tester, api, AppLanguage.vietnamese);
      final container = phase.container(tester);
      final scope = container.read(authControllerProvider).scope;
      await phase.tap(tester, 'nav-account');
      await phase.tap(tester, 'logout');
      await phase.tap(tester, 'logout-all-option');
      expect(
        find.textContaining('mọi thiết bị, kể cả máy này'),
        findsOneWidget,
      );
      await tester.tap(find.text('Ở lại'));
      await tester.pumpAndSettle();
      expect(api.requests.where((r) => r.path == 'me/logout-all'), isEmpty);
      await phase.tap(tester, 'logout');
      await phase.tap(tester, 'logout-all-option');
      await phase.tap(tester, 'confirm-logout-all');
      expect(container.read(authControllerProvider).scope, same(scope));
      expect(
        find.textContaining('Chưa xác nhận đăng xuất mọi thiết bị'),
        findsOneWidget,
      );
      succeed = true;
      await phase.tap(tester, 'logout');
      await phase.tap(tester, 'logout-all-option');
      await phase.tap(tester, 'confirm-logout-all');
      expect(container.read(authControllerProvider).scope, isNull);
      expect(
        container.read(profileControllerProvider).profile.displayName,
        isEmpty,
      );
      expect(find.byKey(const Key('auth-email')), findsOneWidget);
    },
  );
  testWidgets('confirmation cannot log out a replacement login', (
    tester,
  ) async {
    phase.layout(tester, 390, 1);
    final api = phase.fixture(
      (r) async => throw StateError('No logout request allowed'),
    );
    await phase.signIn(tester, api, AppLanguage.vietnamese);
    final container = phase.container(tester);
    await phase.tap(tester, 'nav-account');
    await phase.tap(tester, 'logout');
    await phase.tap(tester, 'logout-all-option');
    final auth = container.read(authControllerProvider.notifier);
    auth.signOut();
    unawaited(auth.signIn('test@example.invalid', 'password'));
    await tester.pumpAndSettle();
    // The modal can outlive the account route while credentials change.
    final confirm = find.byKey(const Key('confirm-logout-all'));
    if (confirm.evaluate().isNotEmpty) {
      await tester.tap(confirm);
      await tester.pumpAndSettle();
    }
    expect(container.read(authControllerProvider).scope?.principalId, '8');
    expect(api.requests.where((r) => r.path.contains('logout')), isEmpty);
  });
}

Future<void> tap(WidgetTester tester, String key) async {
  await tester.pumpAndSettle();
  await phase.visible(tester, key);
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(Key(key)));
  await tester.pumpAndSettle();
}
