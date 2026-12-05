import 'dart:async';
import 'package:dio/dio.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/profile/application/account_closure_controller.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'account_closure_api_test.dart' show preview, receipt;
import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show enterAccount;
import 'phase1_refund_rfid_test.dart' as phase;

Future<void> open(
  WidgetTester tester,
  DriverApiFixture api,
  AppLanguage language,
) async {
  await phase.signIn(tester, api, language);
  await phase.tap(tester, 'nav-account');
  await phase.tap(tester, 'open-account-closure');
}

int posts(DriverApiFixture api) =>
    api.requests.where((r) => r.path == 'me/account/close').length;
FilledButton continueButton(WidgetTester tester) =>
    tester.widget<FilledButton>(find.byKey(const Key('closure-continue')));

void main() {
  WidgetController.hitTestWarningShouldBeFatal = true;
  for (final language in AppLanguage.values) {
    for (final width in [320.0, 390.0]) {
      for (final scale in [1.0, 2.0]) {
        testWidgets(
          '$language $width/$scale explicit waive, final cancel and success receipt',
          (tester) async {
            phase.layout(tester, width, scale);
            final api = phase.fixture(
              (r) async =>
                  reply(200, r.method == 'GET' ? preview() : receipt()),
            );
            await open(tester, api, language);
            final container = phase.container(tester);
            expect(container.read(accountClosureProvider).waive, false);
            expect(continueButton(tester).onPressed, isNotNull);
            await phase.tap(tester, 'closure-waive');
            expect(continueButton(tester).onPressed, isNull);
            await phase.tap(tester, 'closure-waive-consent');
            expect(continueButton(tester).onPressed, isNotNull);
            await phase.tap(tester, 'closure-continue');
            expect(posts(api), 0);
            expect(find.byType(AlertDialog), findsOneWidget);
            expect(
              tester.getSize(find.byKey(const Key('closure-confirm'))).height,
              greaterThanOrEqualTo(48),
            );
            await phase.tap(tester, 'closure-cancel');
            expect(posts(api), 0);
            await phase.tap(tester, 'closure-continue');
            await phase.tap(tester, 'closure-confirm');
            expect(posts(api), 1);
            expect(
              api.requests.lastWhere((r) => r.path == 'me/account/close').data,
              {'waive_balance': true},
            );
            expect(container.read(authControllerProvider).scope, isNull);
            expect(
              container
                  .read(routerProvider)
                  .routeInformationProvider
                  .value
                  .uri
                  .path,
              '/account-closure-outcome',
            );
            expect(find.textContaining('DC-7-20261130120000'), findsOneWidget);
            expect(
              container.read(closureOutcomeProvider)!.result!.refundTotalVnd,
              10000,
            );
            if (language == AppLanguage.vietnamese &&
                width == 390 &&
                scale == 1) {
              var failCopy = false;
              String? copied;
              tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
                SystemChannels.platform,
                (call) async {
                  if (call.method == 'Clipboard.setData') {
                    if (failCopy) throw PlatformException(code: 'unavailable');
                    copied = (call.arguments as Map)['text'] as String;
                  }
                  return null;
                },
              );
              addTearDown(
                () => tester.binding.defaultBinaryMessenger
                    .setMockMethodCallHandler(SystemChannels.platform, null),
              );
              await phase.tap(tester, 'copy-closure-reference');
              expect(copied, 'DC-7-20261130120000');
              expect(find.text('Đã sao chép mã hỗ trợ'), findsOneWidget);
              await tester.pump(const Duration(seconds: 5));
              failCopy = true;
              await phase.tap(tester, 'copy-closure-reference');
              expect(
                find.text('Chưa sao chép được. Hãy nhấn giữ mã để sao chép.'),
                findsOneWidget,
              );
              expect(
                container.read(closureOutcomeProvider)!.result!.refundTotalVnd,
                10000,
              );
              expect(container.read(authControllerProvider).scope, isNull);
              expect(posts(api), 1);
              ScaffoldMessenger.of(
                tester.element(find.byKey(const Key('closure-login'))),
              ).removeCurrentSnackBar();
              await tester.pumpAndSettle();
            }
            await phase.tap(tester, 'closure-login');
            expect(container.read(closureOutcomeProvider), isNull);
            expect(tester.takeException(), isNull);
          },
        );
      }
    }
  }
  for (final code in [
    'negative_balance',
    'top_up_pending',
    'session_unsettled',
    'refund_open',
    'rfid_hold',
    'future_blocker',
  ]) {
    testWidgets('$code blocks confirmation and lists MSG23', (tester) async {
      final api = phase.fixture(
        (r) async => reply(
          200,
          preview(
            blockers: [
              {'code': code},
            ],
          ),
        ),
      );
      await open(tester, api, AppLanguage.vietnamese);
      expect(continueButton(tester).onPressed, isNull);
      expect(find.text('Chưa thể đóng tài khoản'), findsOneWidget);
      expect(posts(api), 0);
    });
  }
  testWidgets(
    'zero defaults refund, negative balance fails closed without blocker',
    (tester) async {
      var balance = 0;
      final api = phase.fixture(
        (r) async => reply(200, preview(balance: balance)),
      );
      await open(tester, api, AppLanguage.vietnamese);
      expect(continueButton(tester).onPressed, isNotNull);
      balance = -1;
      await phase.tap(tester, 'closure-refresh');
      expect(continueButton(tester).onPressed, isNull);
      expect(find.text('Chưa thể đóng tài khoản'), findsOneWidget);
    },
  );
  testWidgets(
    'preview error retries without POST; 409 fresh blockers reset consent',
    (tester) async {
      var reads = 0;
      final api = phase.fixture((r) async {
        if (r.method == 'GET' && r.path == 'reservations') {
          return reply(200, {
            'items': [],
            'total': 0,
            'page': 1,
            'page_size': 20,
          });
        }
        if (r.method == 'GET' && r.path == 'me/account/close-preview') {
          return ++reads == 1 ? reply(503, {}) : reply(200, preview());
        }
        if (r.method != 'POST' || r.path != 'me/account/close') {
          throw StateError('Unexpected ${r.method} ${r.path}');
        }
        return reply(409, {
          'error': 'account_closure_blocked',
          'blockers': [
            {'code': 'rfid_hold'},
          ],
        });
      });
      await open(tester, api, AppLanguage.vietnamese);
      expect(continueButton(tester).onPressed, isNull);
      await phase.tap(tester, 'closure-refresh');
      await phase.tap(tester, 'closure-waive');
      await phase.tap(tester, 'closure-waive-consent');
      await phase.tap(tester, 'closure-continue');
      await phase.tap(tester, 'closure-confirm');
      final state = phase.container(tester).read(accountClosureProvider);
      expect(state.issue, ClosureIssue.blocked);
      expect(state.blockers.single.code, 'rfid_hold');
      expect(state.consent, false);
      expect(continueButton(tester).onPressed, isNull);
      await phase.tap(tester, 'closure-refresh');
      expect(phase.container(tester).read(accountClosureProvider).waive, false);
      expect(posts(api), 1);
    },
  );
  testWidgets(
    'double submit/back guarded; timeout remains unknown across reentry',
    (tester) async {
      final pending = Completer<ResponseBody>();
      final api = phase.fixture(
        (r) async => r.method == 'GET' ? reply(200, preview()) : pending.future,
      );
      await open(tester, api, AppLanguage.vietnamese);
      final container = phase.container(tester);
      final controller = container.read(accountClosureProvider.notifier);
      final p = container.read(accountClosureProvider).preview!;
      final action = controller.close(p, AppLanguage.vietnamese);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      await controller.close(p, AppLanguage.vietnamese);
      await tester.pump();
      expect(tester.widget<PopScope>(find.byType(PopScope).last).canPop, false);
      await tester.binding.handlePopRoute();
      await tester.pump();
      expect(
        container
            .read(routerProvider)
            .routerDelegate
            .currentConfiguration
            .last
            .matchedLocation,
        '/profile/close',
      );
      expect(find.byKey(const Key('closure-continue')), findsOneWidget);
      expect(posts(api), 1);
      pending.completeError(
        DioException(
          requestOptions: RequestOptions(),
          type: DioExceptionType.receiveTimeout,
        ),
      );
      await tester.pumpAndSettle();
      await action;
      expect(
        container.read(accountClosureProvider).issue,
        ClosureIssue.unknown,
      );
      container.read(routerProvider).go('/profile');
      await tester.pumpAndSettle();
      await phase.tap(tester, 'open-account-closure');
      expect(
        container.read(accountClosureProvider).issue,
        ClosureIssue.unknown,
      );
      expect(continueButton(tester).onPressed, isNull);
      expect(posts(api), 1);
    },
  );
  for (final posting in [false, true]) {
    testWidgets(
      'late ${posting ? 'POST' : 'preview'} cannot cross logout/new identity',
      (tester) async {
        final pending = Completer<ResponseBody>();
        var hold = false;
        final api = phase.fixture(
          (r) async => hold ? pending.future : reply(200, preview()),
        );
        await open(tester, api, AppLanguage.vietnamese);
        final container = phase.container(tester);
        final controller = container.read(accountClosureProvider.notifier);
        hold = true;
        final action = posting
            ? controller.close(
                container.read(accountClosureProvider).preview!,
                AppLanguage.vietnamese,
              )
            : controller.refresh();
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));
        expect(
          api.requests.where(
            (r) =>
                r.path ==
                (posting ? 'me/account/close' : 'me/account/close-preview'),
          ),
          hasLength(posting ? 1 : 2),
        );
        container.read(authControllerProvider.notifier).signOut();
        await tester.pumpAndSettle();
        // An uncertain closure notice survives sign-out, but not a new driver.
        if (posting) await phase.tap(tester, 'closure-login');
        await enterAccount(tester);
        pending.complete(reply(200, posting ? receipt() : preview()));
        await action;
        await tester.pumpAndSettle();
        expect(container.read(authControllerProvider).scope!.principalId, '8');
        expect(container.read(closureOutcomeProvider), isNull);
        expect(container.read(accountClosureProvider).preview, isNull);
        expect(find.textContaining('DC-7-20261130120000'), findsNothing);
        expect(tester.takeException(), isNull);
      },
    );
  }
  testWidgets('dispose during preview cancels I/O and drops late preview', (
    tester,
  ) async {
    final pending = Completer<ResponseBody>();
    final api = phase.fixture((r) async => pending.future);
    await phase.signIn(tester, api, AppLanguage.vietnamese);
    final container = phase.container(tester);
    container.read(routerProvider).go('/profile/close');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    final request = api.requests.lastWhere(
      (r) => r.path == 'me/account/close-preview',
    );
    container.read(routerProvider).go('/profile');
    await tester.pumpAndSettle();
    expect(request.cancelToken!.isCancelled, true);
    pending.complete(reply(200, preview()));
    await tester.pumpAndSettle();
    expect(container.read(accountClosureProvider).preview, isNull);
    expect(tester.takeException(), isNull);
  });
  testWidgets(
    'lost response then revoked tokens preserves unknown signed-out outcome',
    (tester) async {
      var revoked = false;
      final api = phase.fixture((r) async {
        if (r.path == 'auth/refresh') {
          return reply(401, {'error': 'invalid_refresh_token'});
        }
        if (revoked) return reply(401, {'error': 'unauthorized'});
        if (r.method == 'GET') return reply(200, preview());
        revoked = true;
        throw DioException(
          requestOptions: r,
          type: DioExceptionType.receiveTimeout,
        );
      });
      await open(tester, api, AppLanguage.vietnamese);
      await phase.tap(tester, 'closure-continue');
      await phase.tap(tester, 'closure-confirm');
      expect(continueButton(tester).onPressed, isNull);
      await phase.tap(tester, 'closure-refresh');
      final container = phase.container(tester);
      expect(container.read(authControllerProvider).scope, isNull);
      expect(container.read(closureOutcomeProvider)!.result, isNull);
      expect(find.textContaining('Chưa xác định tài khoản'), findsOneWidget);
      expect(posts(api), 1);
    },
  );
  testWidgets(
    'successful receipt is cleared automatically before another driver',
    (tester) async {
      final api = phase.fixture(
        (r) async => reply(200, r.method == 'GET' ? preview() : receipt()),
      );
      await open(tester, api, AppLanguage.vietnamese);
      await phase.tap(tester, 'closure-continue');
      await phase.tap(tester, 'closure-confirm');
      final container = phase.container(tester);
      final login = container
          .read(authControllerProvider.notifier)
          .signIn('test@example.invalid', 'password');
      await tester.pumpAndSettle();
      await login;
      expect(container.read(authControllerProvider).scope!.principalId, '8');
      expect(container.read(closureOutcomeProvider), isNull);
      expect(find.textContaining('DC-7-20261130120000'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );
}
