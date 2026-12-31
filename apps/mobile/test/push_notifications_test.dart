import 'dart:async';
import 'package:driver_app/features/charging/application/push_notifications_controller.dart';
import 'package:driver_app/features/charging/application/charge_session_controller.dart';
import 'package:driver_app/features/charging/application/charge_start_controller.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/domain/charge_start.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/charging/domain/session_notice.dart';
import 'package:flutter_test/flutter_test.dart';
import 'support/push_notifications_fakes.dart';
import 't146_owned_sessions_test.dart' as selection;
import 't146_session_fixture.dart' as fixture;

void main() {
  test(
    'four legacy kinds tolerate extra data; optional valid episode takes priority',
    () {
      for (final kind in SessionNoticeKind.values) {
        final data = {
          'session_id': '78',
          'kind': kind.wire,
          'notice_key': '${kind.wire}@2026-12-03T05:30:00.000Z',
          'extra': {'ignored': true},
        };
        expect(decodeSessionNotice(data)!.kind, kind);
        for (final raw in [null, 12, '', 'bad', '2026-02-30T05:30:00Z']) {
          expect(
            decodeSessionNotice({...data, 'episode_at': raw})!.key,
            data['notice_key'],
          );
        }
        final value = decodeSessionNotice({
          ...data,
          'episode_at': '2026-12-03T05:00:00Z',
        })!;
        expect(value.key, '${kind.wire}@2026-12-03T05:00:00.000Z');
      }
    },
  );
  test(
    'invalid routing identity is discarded, never interpreted as a path',
    () {
      final data = {
        'session_id': '78',
        'kind': 'charging_ended',
        'notice_key': 'charging_ended@2026-12-03T05:30:00Z',
      };
      for (final id in [
        null,
        78,
        '0',
        '../7',
        '78?driver=8',
        '9223372036854775808',
      ]) {
        expect(decodeSessionNotice({...data, 'session_id': id}), isNull);
      }
      for (final key in [
        null,
        12,
        'future@2026-12-03T05:30:00Z',
        'charging_ended@2026-02-30T05:30:00Z',
      ]) {
        expect(decodeSessionNotice({...data, 'notice_key': key}), isNull);
      }
      expect(decodeSessionNotice({...data, 'kind': 'future'}), isNull);
    },
  );
  test(
    'legacy completion dedup allows later stopping episodes and bridges absent episode',
    () {
      final memory = SessionNoticeMemory();
      final first = notice(episode: '2026-12-03T05:00:00Z');
      expect(memory.claimLocal('7', '78'), isTrue);
      expect(memory.claimRemote('7', first), isFalse);
      final alias = notice(
        at: '2026-12-03T05:31:00Z',
        episode: '2026-12-03T05:00:00Z',
      );
      expect(memory.claimRemote('7', alias), isFalse);
      expect(
        memory.claimRemote('7', notice(at: '2026-12-03T05:31:00Z')),
        isFalse,
      );
      expect(
        memory.claimRemote(
          '7',
          notice(at: '2026-12-03T06:30:00Z', episode: '2026-12-03T06:00:00Z'),
        ),
        isTrue,
      );
      expect(memory.claimRemote('8', first), isTrue);
      expect(memory.claimLocal('8', '78'), isFalse);
    },
  );

  late MessagingFake messaging;
  late DeviceFake devices;
  late SessionsFake sessions;
  late LedgerFake ledger;
  late PushNotificationsController controller;
  late List<ChargeSessionTarget> opened;
  setUp(() {
    messaging = MessagingFake();
    devices = DeviceFake();
    sessions = SessionsFake();
    ledger = LedgerFake();
    opened = [];
    controller = PushNotificationsController(
      messaging,
      devices,
      sessions,
      ledger,
      open: (target) {
        opened.add(target);
        return true;
      },
    );
  });
  tearDown(() => controller.dispose());
  test(
    'start never prompts; same FID PUT on login, resume and changed FID; disable DELETE',
    () async {
      await controller.start();
      await flush();
      expect(devices.writes, isEmpty);
      expect(messaging.prompts, 0);
      controller.setScope(ownerA);
      await flush();
      expect(devices.writes, [(owner: ownerA, fid: messaging.fid)]);
      controller.setVisible(false);
      controller.setVisible(true);
      await flush();
      expect(devices.writes.length, 2);
      expect(devices.writes.last.fid, 'fixture-fid-0001');
      messaging.fids.add('fixture-fid-0002');
      await flush();
      expect(devices.writes.last.fid, 'fixture-fid-0002');
      await controller.setEnabled(false);
      await flush();
      expect(devices.writes.last.fid, isNull);
      expect(controller.warning, isTrue);
      expect(messaging.prompts, 0);
      await controller.setEnabled(true);
      await flush();
      expect(messaging.prompts, 1);
      expect(devices.writes.last.fid, 'fixture-fid-0001');
    },
  );
  test(
    'blocked channel/permission never registers and initial read error does not disable sync',
    () async {
      messaging.authorized = false;
      messaging.initialFails = true;
      controller.setScope(ownerA);
      await controller.start();
      await flush();
      expect(controller.ready, isTrue);
      expect(controller.warning, isTrue);
      expect(messaging.registrations, 0);
      expect(messaging.prompts, 0);
      messaging.authorized = true;
      controller.refreshRegistration();
      await flush();
      expect(devices.writes.last.fid, messaging.fid);
    },
  );
  test(
    'missing Firebase configuration fails open with no registration',
    () async {
      messaging.supported = false;
      controller.setScope(ownerA);
      await controller.start();
      await flush();
      expect(controller.ready, isFalse);
      expect(devices.writes, isEmpty);
      expect(messaging.prompts, 0);
    },
  );
  test(
    'account switch cancels old PUT; late result cannot mark new owner synced',
    () async {
      devices.delayed = true;
      controller.setScope(ownerA);
      await controller.start();
      await flush();
      expect(devices.writes.single.owner, ownerA);
      controller.setScope(ownerB);
      expect(devices.cancellations, 1);
      devices.gates.first.complete();
      await flush();
      expect(devices.writes.last.owner, ownerB);
      devices.gates.last.complete();
      await flush();
      expect(controller.registrationFailed, isFalse);
      controller.setScope(null);
      await flush();
      expect(devices.writes.length, 2);
    },
  );
  test(
    'foreground is owned, deduped and immediately suppressed after opt out',
    () async {
      controller.setScope(ownerA);
      await controller.start();
      await flush();
      final event = notice();
      messaging.received.add(event);
      await flush();
      expect(controller.banner, same(event));
      expect(sessions.targets.single.scope, ownerA);
      controller.dismiss();
      messaging.received.add(event);
      await flush();
      expect(controller.banner, isNull);
      await controller.setEnabled(false);
      await flush();
      final count = sessions.targets.length;
      messaging.received.add(notice(kind: 'idle_fee_started'));
      await flush();
      expect(sessions.targets.length, count);
      expect(controller.banner, isNull);
    },
  );
  test(
    'opt out suppresses an already inflight foreground ownership result',
    () async {
      controller.setScope(ownerA);
      await controller.start();
      await flush();
      sessions.delayed = true;
      messaging.received.add(notice());
      await flush();
      await controller.setEnabled(false);
      await flush();
      sessions.gates.single.complete(fixture.progress());
      await flush();
      expect(controller.banner, isNull);
    },
  );
  test(
    'unowned foreground or tap reveals no session, and late A response cannot open for B',
    () async {
      controller.setScope(ownerA);
      await controller.start();
      await flush();
      sessions.denied = true;
      messaging.received.add(notice());
      messaging.taps.add(notice());
      await flush();
      expect(controller.banner, isNull);
      expect(opened, isEmpty);
      sessions.denied = false;
      sessions.delayed = true;
      messaging.taps.add(notice(session: '79'));
      await flush();
      controller.setScope(ownerB);
      sessions.gates.last.complete(fixture.progress());
      await flush();
      expect(opened, isEmpty);
      expect(controller.banner, isNull);
      expect(sessions.cancellations, greaterThan(0));
    },
  );
  test(
    'cold tap survives initial sign in and opens correct session only once',
    () async {
      messaging.initial = notice(session: '79');
      await controller.start();
      await flush();
      expect(opened, isEmpty);
      controller.setScope(ownerA);
      await flush();
      expect(opened, [(scope: ownerA, id: '79')]);
      messaging.taps.add(messaging.initial!);
      await flush();
      expect(opened.length, 1);
    },
  );
  test(
    'delayed initial native result is dropped after logout/account switch',
    () async {
      messaging.initialGate = Completer();
      final starting = controller.start();
      await flush();
      controller.setScope(ownerA);
      await flush();
      controller.setScope(null);
      controller.setScope(ownerB);
      messaging.initialGate!.complete(notice());
      await starting;
      await flush();
      expect(opened, isEmpty);
      expect(sessions.targets, isEmpty);
      expect(devices.writes.last.owner, ownerB);
    },
  );
  test(
    'rapid inactive/resume retains tap until cancelled request actually completes',
    () async {
      controller.setScope(ownerA);
      await controller.start();
      await flush();
      sessions.delayed = true;
      messaging.taps.add(notice());
      await flush();
      controller.setVisible(false);
      controller.setVisible(true);
      await flush();
      expect(sessions.targets.length, 1);
      sessions.gates.first.completeError(
        const ChargeSessionException(ChargeSessionIssue.retry),
      );
      await flush();
      expect(sessions.targets.length, 2);
      sessions.gates.last.complete(fixture.progress());
      await flush();
      expect(opened, [(scope: ownerA, id: '78')]);
    },
  );
  test(
    'unresolved stop and another live selected session reject stale notice selection',
    () async {
      final c = selection.container();
      addTearDown(c.dispose);
      final current = (scope: selection.scopeA, id: '78');
      final other = (scope: selection.scopeA, id: '79');
      c
          .read(selectedChargeSessionProvider.notifier)
          .select(
            fixture.summary(selection.scopeA, origin: 'app_qr'),
            target: current,
          );
      expect(
        c.read(noticeChargeSessionProvider.notifier).select(other),
        isFalse,
      );
      await c
          .read(chargeStopProvider.notifier)
          .send(
            current,
            retry: false,
            progress: fixture.progress(
              origin: SessionOrigin.appQr,
              canStop: true,
            ),
          );
      c.read(selectedChargeSessionProvider.notifier).clear();
      expect(c.read(chargeStopProvider)!.unresolved, isTrue);
      expect(
        c.read(noticeChargeSessionProvider.notifier).select(other),
        isFalse,
      );
      expect(
        c.read(noticeChargeSessionProvider.notifier).select(current),
        isTrue,
      );
    },
  );
  test(
    'tap aliases dedup the same stopping episode even if notice time changes',
    () async {
      controller.setScope(ownerA);
      await controller.start();
      await flush();
      messaging.taps.add(notice(episode: '2026-12-03T05:00:00Z'));
      await flush();
      messaging.taps.add(
        notice(at: '2026-12-03T05:31:00Z', episode: '2026-12-03T05:00:00Z'),
      );
      await flush();
      messaging.taps.add(notice(at: '2026-12-03T05:31:00Z'));
      await flush();
      expect(opened.length, 1);
      messaging.taps.add(
        notice(at: '2026-12-03T06:31:00Z', episode: '2026-12-03T06:00:00Z'),
      );
      await flush();
      expect(opened.length, 2);
    },
  );
  test(
    'notice selection blocks ongoing/unresolved start and stop; automatic adoption cannot replace it',
    () async {
      final c = selection.container();
      addTearDown(c.dispose);
      final scope = selection.scopeA,
          target = (scope: selection.scopeA, id: '78');
      final notifier = c.read(noticeChargeSessionProvider.notifier);
      expect(notifier.select(target), isTrue);
      expect(c.read(confirmedChargeSessionProvider), target);
      final other = fixture.summary(scope, id: '79');
      expect(
        c
            .read(selectedChargeSessionProvider.notifier)
            .select(other, target: (scope: scope, id: '79'), automatic: true),
        isFalse,
      );
      notifier.clear();
      expect(c.read(confirmedChargeSessionProvider), isNull);
      final start = c.read(chargeStartProvider.notifier) as selection.TestStart;
      start.put(ChargeStartState(selection.attempt()));
      expect(notifier.select(target), isFalse);
      start.put(
        ChargeStartState(
          selection.attempt(),
          snapshot: const ChargeStartSnapshot(
            intentId: '41',
            sessionId: '79',
            outcome: ChargeStartOutcome.active,
            effectConfirmed: true,
            version: 1,
            maxLimitValue: null,
          ),
        ),
      );
      expect(notifier.select(target), isFalse);
      start.put(
        ChargeStartState(
          selection.attempt(),
          snapshot: const ChargeStartSnapshot(
            intentId: '41',
            sessionId: '79',
            outcome: ChargeStartOutcome.active,
            effectConfirmed: true,
            version: 1,
            maxLimitValue: null,
          ),
          sessionEnded: true,
        ),
      );
      expect(notifier.select(target), isTrue);
      c.read(selectedChargeSessionProvider.notifier).clear();
      expect(c.read(noticeChargeSessionProvider), isNull);
    },
  );
}
