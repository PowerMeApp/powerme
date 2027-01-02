import 'dart:async';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/charging/application/charge_session_controller.dart';
import 'package:driver_app/features/charging/application/live_idle_notices_controller.dart';
import 'package:driver_app/features/charging/data/idle_progress_json.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/charging/domain/idle_progress.dart';
import 'package:driver_app/features/charging/domain/session_notice.dart';
import 'package:driver_app/features/charging/presentation/live_idle_panel.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter_test/flutter_test.dart';
import 't250_idle_fixture.dart';

const target = (scope: AuthScope(principalId: '7', generation: 1), id: '78');
const vi = AppCopy(AppLanguage.vietnamese);

class MemoryLedger implements SessionNoticeLedger {
  MemoryLedger(this.memory);
  final SessionNoticeMemory memory;
  final claims = <String>[];
  @override
  Future<bool> claim(String account, SessionNotice notice) async {
    claims.add(notice.noticeKey);
    return memory.claimRemote(account, notice);
  }
}

class IdleRepository implements ChargeSessionRepository {
  ChargeProgress next = idleProgress();
  int reads = 0;
  Completer<ChargeProgress>? gate;
  bool fail = false;
  @override
  ChargeSessionRead<ChargeProgress> progress(ChargeSessionTarget target) {
    reads++;
    return (
      result:
          gate?.future ??
          (fail
              ? Future.error(
                  const ChargeSessionException(ChargeSessionIssue.retry),
                )
              : Future.value(next)),
      cancel: () {},
    );
  }

  @override
  ChargeSessionRead<PostedChargeStatement> statement(
    ChargeSessionTarget target,
  ) => throw StateError('No statement');
  @override
  Future<ChargeStopOutcome> stop(
    ChargeSessionTarget target,
    String key, {
    required bool recovering,
  }) => throw StateError('No commands');
}

void main() {
  testWidgets('identical server timestamp does not reset receipt elapsed', (
    tester,
  ) async {
    final repo = IdleRepository()
      ..next = idleProgress(idle: decodeIdleProgress(idleJson()));
    final c = ChargeSessionController(
      repo,
      target,
      recordProgress: (_, _) => true,
    )..setVisible(true);
    await tester.pump();
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    final elapsed = c.idleElapsed;
    c.refreshProgress();
    await tester.pump();
    expect(c.idleElapsed, greaterThanOrEqualTo(elapsed));
    c.dispose();
  });
  test(
    'optional idle degrades safely; zero, malformed and future remain distinct',
    () {
      expect(decodeIdleProgress(null), isNull);
      for (final raw in [
        12,
        [],
        {'state': 'future'},
      ]) {
        final value = decodeIdleProgress(raw)!;
        expect(value.state, IdleState.unknown);
        expect(value.needsPolling, isFalse);
        expect(value.amountVnd, isNull);
      }
      for (final raw in [-1, 1.5, '0', 9007199254740992, null]) {
        final value = decodeIdleProgress({
          ...idleJson(),
          'amount_vnd': raw,
          'server_time': '2026-02-30T00:00:00Z',
        })!;
        expect(value.amountVnd, isNull);
        expect(value.remaining(Duration.zero), isNull);
      }
      expect(decodeIdleProgress(idleJson())!.amountVnd, 0);
      expect(
        decodeLiveChargeNotices([{}, 12, noticeJson('future', '02:30:00')]),
        isEmpty,
      );
    },
  );

  test(
    'countdown uses server anchor and elapsed, clamps without inventing fee changes',
    () {
      final grace = decodeIdleProgress(idleJson())!;
      expect(grace.remaining(Duration.zero), const Duration(minutes: 5));
      expect(
        grace.remaining(const Duration(seconds: 299)),
        const Duration(seconds: 1),
      );
      expect(grace.remaining(const Duration(hours: 2)), Duration.zero);
      expect(grace.state, IdleState.grace);
      expect(grace.amountVnd, 0);
      final waiting = decodeIdleProgress(
        idleJson(state: 'waiting', time: '02:25:00'),
      )!;
      expect(
        waiting.remaining(const Duration(seconds: 10)),
        const Duration(minutes: 4, seconds: 50),
      );
      expect(grace.graceMinutes, 10);
      expect(
        decodeIdleProgress({
          ...idleJson(),
          'fee_starts_at': null,
        })!.remaining(Duration.zero),
        isNull,
      );
    },
  );

  for (final state in ['none', 'final', 'future']) {
    testWidgets('$state never extends polling for a settled session', (
      tester,
    ) async {
      final repo = IdleRepository()
        ..next = idleProgress(idle: decodeIdleProgress(idleJson(state: state)));
      final controller = ChargeSessionController(
        repo,
        target,
        recordProgress: (_, _) => true,
      );
      controller.setVisible(true);
      await tester.pump();
      final reads = repo.reads;
      for (var i = 0; i < 40; i++) {
        await tester.pump(const Duration(seconds: 5));
      }
      expect(repo.reads, reads);
      controller.dispose();
    });
  }

  testWidgets(
    'idle continues through physical stop and posted energy until final',
    (tester) async {
      final repo = IdleRepository()
        ..next = idleProgress(
          status: SessionState.paused,
          stopped: false,
          idle: decodeIdleProgress(
            idleJson(state: 'waiting', time: '02:25:00'),
          ),
        );
      final controller = ChargeSessionController(
        repo,
        target,
        recordProgress: (_, _) => true,
      );
      controller.setVisible(true);
      await tester.pump();
      for (final state in ['grace', 'accruing', 'closed', 'final']) {
        repo.next = idleProgress(
          idle: decodeIdleProgress(idleJson(state: state, time: '02:50:00')),
        );
        await tester.pump(const Duration(seconds: 5));
        expect(
          controller.progress!.idle!.state.name,
          state == 'final' ? 'finalFee' : state,
        );
      }
      final reads = repo.reads;
      await tester.pump(const Duration(seconds: 30));
      expect(repo.reads, reads);
      controller.dispose();
    },
  );

  testWidgets('closed uses a bounded budget and preserves manual refresh', (
    tester,
  ) async {
    final repo = IdleRepository()
      ..next = idleProgress(
        idle: decodeIdleProgress(idleJson(state: 'closed')),
      );
    final c = ChargeSessionController(
      repo,
      target,
      recordProgress: (_, _) => true,
    )..setVisible(true);
    await tester.pump();
    for (var i = 0; i < 26; i++) {
      await tester.pump(const Duration(seconds: 5));
    }
    final count = repo.reads;
    for (var i = 0; i < 40; i++) {
      await tester.pump(const Duration(seconds: 5));
    }
    expect(repo.reads, count);
    c.setVisible(false);
    c.setVisible(true);
    await tester.pump();
    expect(repo.reads, count);
    c.refreshProgress();
    await tester.pump();
    expect(repo.reads, count + 1);
    c.dispose();
  });

  testWidgets(
    'stale responses, failed reads, resume and late background work are guarded',
    (tester) async {
      final repo = IdleRepository()
        ..next = idleProgress(idle: decodeIdleProgress(idleJson()));
      final c = ChargeSessionController(
        repo,
        target,
        recordProgress: (_, _) => true,
      )..setVisible(true);
      await tester.pump();
      final accepted = c.progress;
      repo.next = idleProgress(
        idle: decodeIdleProgress(idleJson(time: '02:34:00')),
      );
      await tester.pump(const Duration(seconds: 5));
      expect(c.progress, same(accepted));
      expect(c.idleFresh, isFalse);
      repo.gate = Completer();
      c.refreshProgress();
      c.setVisible(false);
      repo.gate!.complete(repo.next);
      await tester.pump();
      expect(c.progress, same(accepted));
      expect(c.idleFresh, isFalse);
      repo.gate = null;
      repo.fail = true;
      c.setVisible(true);
      await tester.pump();
      expect(c.idleFresh, isFalse);
      repo.fail = false;
      repo.next = idleProgress(
        idle: decodeIdleProgress(idleJson(time: '02:36:00')),
      );
      c.refreshProgress();
      await tester.pump();
      expect(c.idleFresh, isTrue);
      c.dispose();
    },
  );

  test(
    'late opening claims old keys but displays only newest; FCM and local completion dedup',
    () async {
      final memory = SessionNoticeMemory(),
          ledger = MemoryLedger(SessionNoticeMemory());
      final shared = MemoryLedger(memory);
      final c = LiveIdleNoticesController(
        target,
        shared,
        memory,
        isCurrent: () => true,
      );
      final notices = [
        noticeJson('vehicle_paused', '02:20:00'),
        noticeJson('charging_ended', '02:30:00'),
        noticeJson('idle_grace_ending', '02:38:00'),
        noticeJson('idle_fee_started', '02:40:00'),
      ];
      final progress = noticedProgress(
        idleJson(state: 'accruing', time: '02:50:00'),
        notices,
      );
      await c.observe(progress);
      expect(c.banner!.kind, 'idle_fee_started');
      expect(shared.claims, hasLength(3));
      expect(
        memory.claimProgressKey('7', '78', progress.notices.first.key),
        isFalse,
      );
      expect(memory.claimLocal('7', '78'), isFalse);
      for (final n in progress.notices) {
        final identity = n.identity('78');
        if (identity != null) {
          expect(await shared.claim('7', identity), isFalse);
        }
      }
      c.dismiss();
      await c.observe(progress);
      expect(c.banner, isNull);
      expect(ledger.claims, isEmpty);
      c.dispose();
    },
  );

  test(
    'latest push suppresses and replaces older live banner, including historical paused',
    () async {
      final memory = SessionNoticeMemory(),
          shared = MemoryLedger(SessionNoticeMemory());
      final ledger = MemoryLedger(memory);
      final c = LiveIdleNoticesController(
        target,
        ledger,
        memory,
        isCurrent: () => true,
      );
      await c.observe(
        noticedProgress(idleJson(), [noticeJson('charging_ended', '02:30:00')]),
      );
      expect(c.banner!.kind, 'charging_ended');
      final next = noticedProgress(idleJson(time: '02:39:50'), [
        noticeJson('vehicle_paused', '02:20:00'),
        noticeJson('charging_ended', '02:30:00'),
        noticeJson('idle_grace_ending', '02:38:00'),
      ]);
      expect(
        await ledger.claim('7', next.notices.last.identity('78')!),
        isTrue,
      );
      await c.observe(next);
      expect(c.banner, isNull);
      await c.observe(
        noticedProgress(idleJson(), [noticeJson('vehicle_paused', '02:20:00')]),
      );
      expect(c.banner, isNull);
      expect(shared.claims, isEmpty);
      c.dispose();
    },
  );

  test(
    'same identity reads revised no-fee flag; copy never promises a fresh grace period',
    () async {
      final memory = SessionNoticeMemory();
      final ledger = MemoryLedger(memory);
      final c = LiveIdleNoticesController(
        target,
        ledger,
        memory,
        isCurrent: () => true,
      );
      await c.observe(
        noticedProgress(idleJson(), [noticeJson('charging_ended', '02:30:00')]),
      );
      expect(
        liveNoticeMessage(c.banner!, decodeIdleProgress(idleJson()), vi),
        contains('Rút súng trước'),
      );
      await c.observe(
        noticedProgress(idleJson(), [
          noticeJson('charging_ended', '02:31:00', applies: false),
        ]),
      );
      expect(c.banner!.idleFeeApplies, isFalse);
      expect(
        liveNoticeMessage(c.banner!, decodeIdleProgress(idleJson()), vi),
        'Đã ngừng sạc.',
      );
      final n = decodeLiveChargeNotices([
        noticeJson('charging_ended', '02:30:00'),
      ]).single;
      for (final state in ['closed', 'final']) {
        expect(
          liveNoticeMessage(n, decodeIdleProgress(idleJson(state: state)), vi),
          'Đã ngừng sạc.',
        );
      }
      expect(
        liveNoticeMessage(
          n,
          decodeIdleProgress(idleJson()),
          vi,
          sinceResponse: const Duration(minutes: 6),
        ),
        'Đã ngừng sạc.',
      );
      final grace = decodeLiveChargeNotices([
        noticeJson('idle_grace_ending', '02:38:00'),
      ]).single;
      expect(
        liveNoticeMessage(
          grace,
          decodeIdleProgress(idleJson(time: '02:39:59')),
          vi,
        ),
        startsWith('Sắp hết thời gian miễn phí.'),
      );
      c.dispose();
    },
  );

  test(
    'local completion first, legacy keys and new episodes remain deduplicated',
    () async {
      final memory = SessionNoticeMemory();
      final ledger = MemoryLedger(memory);
      final c = LiveIdleNoticesController(
        target,
        ledger,
        memory,
        isCurrent: () => true,
      );
      expect(memory.claimLocal('7', '78'), isTrue);
      await c.observe(
        noticedProgress(null, [noticeJson('charging_ended', '02:30:00')]),
      );
      expect(c.banner, isNull);
      final legacy = noticeJson('charging_ended', '02:30:00')
        ..remove('episode_at');
      await c.observe(noticedProgress(null, [legacy]));
      expect(c.banner, isNull);
      await c.observe(
        noticedProgress(null, [
          noticeJson('charging_ended', '03:30:00', episode: '03:00:00'),
        ]),
      );
      expect(c.banner, isNotNull);
      c.dispose();
    },
  );
}
