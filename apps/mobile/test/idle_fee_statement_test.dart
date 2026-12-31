import 'dart:async';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/charging/application/charge_session_controller.dart';
import 'package:driver_app/features/charging/data/statement_details_json.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/charging/presentation/charge_statement_card.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart' hide ConnectionState;
import 'package:flutter_test/flutter_test.dart';
import 't146_session_fixture.dart' as fixture;

PostedChargeStatement posted(Map<String, dynamic> extension) =>
    PostedChargeStatement(
      energyWh: 2000,
      amountVnd: 8400,
      earnedPoints: 8,
      createdAt: DateTime.utc(2026, 12, 3),
      details: decodeStatementDetails(extension),
    );

class Repository implements ChargeSessionRepository {
  int reads = 0;
  Completer<PostedChargeStatement>? gate;
  bool cancelled = false, fail = false;
  PostedChargeStatement next = posted({
    'idle_fee': {'state': 'pending'},
    'total_vnd': 8400,
  });
  @override
  ChargeSessionRead<PostedChargeStatement> statement(
    ChargeSessionTarget target,
  ) {
    reads++;
    return (
      result:
          gate?.future ??
          (fail
              ? Future.error(
                  const ChargeSessionException(ChargeSessionIssue.retry),
                )
              : Future.value(next)),
      cancel: () {
        cancelled = true;
      },
    );
  }

  @override
  ChargeSessionRead<ChargeProgress> progress(ChargeSessionTarget target) => (
    result: Future.value(
      fixture.progress(
        status: SessionState.reconciled,
        meterStop: 2000,
        statement: true,
        settlement: SettlementState.posted,
      ),
    ),
    cancel: () {},
  );
  @override
  Future<ChargeStopOutcome> stop(
    ChargeSessionTarget target,
    String key, {
    required bool recovering,
  }) => throw StateError('No writes');
}

void main() {
  test(
    'legacy absence, explicit null, pending and final zero/positive stay distinct',
    () {
      expect(decodeStatementDetails({}).idleFee, isNull);
      expect(
        decodeStatementDetails({'idle_fee': null}).idleFee!.state,
        StatementIdleFeeState.notCharged,
      );
      final pending = decodeStatementDetails({
        'idle_fee': {'state': 'pending', 'amount_vnd': 0},
      }).idleFee!;
      expect(pending.state, StatementIdleFeeState.pending);
      expect(pending.amountVnd, isNull);
      for (final amount in [0, 15000]) {
        final details = decodeStatementDetails({
          'idle_fee': {'state': 'final', 'amount_vnd': amount, 'minutes': 25},
          'total_vnd': 23400,
        });
        expect(details.idleFee!.amountVnd, amount);
        expect(details.idleFee!.minutes, 25);
        expect(details.totalVnd, 23400);
      }
    },
  );
  test(
    'malformed/future optional values never imply zero or replace energy',
    () {
      for (final raw in [
        12,
        [],
        {'state': 'future'},
        {'state': 'final'},
        for (final amount in [-1, 1.5, '0', 9007199254740992])
          {'state': 'final', 'amount_vnd': amount},
      ]) {
        final value = posted({'idle_fee': raw, 'total_vnd': '23400'});
        expect(value.details!.idleFee!.state, StatementIdleFeeState.unknown);
        expect(value.details!.totalVnd, isNull);
        expect(value.amountVnd, 8400);
        expect(value.earnedPoints, 8);
      }
      expect(decodeStatementDetails({'total_vnd': 0}).totalVnd, 0);
    },
  );
  for (final language in AppLanguage.values) {
    for (final scale in [1.0, 2.0]) {
      testWidgets(
        'itemized server amounts, pending refresh and zero ${language.name}/$scale',
        (tester) async {
          final copy = AppCopy(language);
          tester.view.physicalSize = Size(scale == 1 ? 390 : 320, 900);
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          var refreshes = 0;
          Future<void> show(Map<String, dynamic> raw) async {
            await tester.pumpWidget(
              MaterialApp(
                theme: powerMeTheme(),
                home: MediaQuery(
                  data: MediaQueryData(textScaler: TextScaler.linear(scale)),
                  child: Scaffold(
                    body: SingleChildScrollView(
                      child: ChargeStatementCard(
                        copy: copy,
                        statement: posted(raw),
                        issue: null,
                        retry: () {
                          refreshes++;
                        },
                        sessionId: '812',
                      ),
                    ),
                  ),
                ),
              ),
            );
            await tester.pumpAndSettle();
          }

          await show({
            'idle_fee': {'state': 'pending'},
            'total_vnd': 8400,
          });
          expect(find.text(copy.text('Chưa chốt', 'Pending')), findsOneWidget);
          expect(
            find.text(copy.text('Tổng đã ghi nhận', 'Posted total')),
            findsOneWidget,
          );
          expect(
            find.text(copy.text('Đã quyết toán', 'Settled')),
            findsNothing,
          );
          await tester.ensureVisible(find.byKey(const Key('refresh-idle-fee')));
          await tester.tap(find.byKey(const Key('refresh-idle-fee')));
          expect(refreshes, 1);
          await show({
            'idle_fee': {'state': 'final', 'amount_vnd': 15000},
            'total_vnd': 24001,
          });
          expect(
            find.text(copy.text('−24.001 đ', '−24,001 VND')),
            findsOneWidget,
          );
          expect(
            find.text(copy.text('−15.000 đ', '−15,000 VND')),
            findsOneWidget,
          );
          expect(
            find.text(copy.text('−8.400 đ', '−8,400 VND')),
            findsOneWidget,
          );
          expect(
            find.text(copy.text('−23.400 đ', '−23,400 VND')),
            findsNothing,
          );
          expect(find.byKey(const Key('refresh-idle-fee')), findsNothing);
          await show({
            'idle_fee': {'state': 'final', 'amount_vnd': 0},
            'total_vnd': 8400,
          });
          expect(find.text(copy.text('0 đ', '0 VND')), findsOneWidget);
          await show({'idle_fee': null, 'total_vnd': 8400});
          expect(
            find.text(copy.text('Không thu', 'Not charged')),
            findsOneWidget,
          );
          await show({
            'idle_fee': {'state': 'final', 'amount_vnd': -1},
          });
          expect(
            find.text(copy.text('Chưa có thông tin', 'Unavailable')),
            findsOneWidget,
          );
          expect(find.text('—'), findsOneWidget);
          expect(tester.takeException(), isNull);
        },
      );
    }
  }
  testWidgets(
    'pending retry, failure retains amounts, resume drops late result and final stops reads',
    (tester) async {
      final repository = Repository();
      final controller = ChargeSessionController(repository, (
        scope: const AuthScope(principalId: '7', generation: 1),
        id: '78',
      ), recordProgress: (_, _) => true);
      addTearDown(controller.dispose);
      controller.setVisible(true);
      await tester.pump();
      expect(repository.reads, 1);
      repository.fail = true;
      controller.retryStatement();
      await tester.pump();
      expect(controller.statement!.amountVnd, 8400);
      expect(controller.statementIssue, ChargeSessionIssue.retry);
      repository.fail = false;
      repository.gate = Completer();
      controller.retryStatement();
      controller.setVisible(false);
      repository.gate!.complete(
        posted({
          'idle_fee': {'state': 'final', 'amount_vnd': 0},
          'total_vnd': 8400,
        }),
      );
      await tester.pump();
      expect(repository.cancelled, isTrue);
      expect(
        controller.statement!.details!.idleFee!.state,
        StatementIdleFeeState.pending,
      );
      repository.gate = null;
      repository.next = posted({
        'idle_fee': {'state': 'final', 'amount_vnd': 15000},
        'total_vnd': 23400,
      });
      controller.setVisible(true);
      await tester.pump();
      expect(controller.statement!.details!.totalVnd, 23400);
      final reads = repository.reads;
      controller.retryStatement();
      await tester.pump(const Duration(seconds: 20));
      expect(repository.reads, reads);
    },
  );
}
