import 'dart:async';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/domain/push_notifications.dart';
import 'package:driver_app/features/charging/domain/session_notice.dart';
import '../t146_session_fixture.dart' as fixture;

const ownerA = AuthScope(principalId: '7', generation: 1);
const ownerB = AuthScope(principalId: '8', generation: 2);
SessionNotice notice({
  String session = '78',
  String kind = 'charging_ended',
  String at = '2026-12-03T05:30:00.000Z',
  Object? episode,
}) => decodeSessionNotice({
  'session_id': session,
  'kind': kind,
  'notice_key': '$kind@$at',
  'episode_at': ?episode,
})!;

class MessagingFake implements PushMessaging {
  final fids = StreamController<String>.broadcast(sync: true);
  final received = StreamController<SessionNotice>.broadcast(sync: true);
  final taps = StreamController<SessionNotice>.broadcast(sync: true);
  bool supported = true,
      enabled = true,
      authorized = true,
      initialFails = false;
  int registrations = 0, prompts = 0, settingsOpened = 0;
  String fid = 'fixture-fid-0001';
  SessionNotice? initial;
  Completer<SessionNotice?>? initialGate;
  Completer<PushSettings>? settingsGate;
  @override
  Future<bool> initialize() async => supported;
  @override
  Stream<String> get registered => fids.stream;
  @override
  Stream<SessionNotice> get messages => received.stream;
  @override
  Stream<SessionNotice> get opened => taps.stream;
  @override
  Future<SessionNotice?> initialMessage() async {
    if (initialFails) throw StateError('Initial message unavailable');
    return initialGate?.future ?? initial;
  }

  @override
  Future<void> register() async {
    registrations++;
    fids.add(fid);
  }

  @override
  Future<PushSettings> settings() async =>
      settingsGate?.future ?? (enabled: enabled, authorized: authorized);
  @override
  Future<void> setEnabled(bool value) async {
    enabled = value;
  }

  @override
  Future<void> requestPermission(bool Function() current) async {
    if (current()) prompts++;
  }

  @override
  Future<void> openSettings() async {
    settingsOpened++;
  }

  @override
  void dispose() {
    unawaited(fids.close());
    unawaited(received.close());
    unawaited(taps.close());
  }
}

class DeviceFake implements PushDeviceRepository {
  final writes = <({AuthScope owner, String? fid})>[];
  final gates = <Completer<void>>[];
  bool delayed = false;
  int cancellations = 0;
  ChargeSessionRead<void> write(AuthScope scope, String? fid) {
    writes.add((owner: scope, fid: fid));
    final gate = Completer<void>();
    gates.add(gate);
    if (!delayed) gate.complete();
    return (
      result: gate.future,
      cancel: () {
        cancellations++;
      },
    );
  }

  @override
  ChargeSessionRead<void> put(AuthScope scope, String fid) => write(scope, fid);
  @override
  ChargeSessionRead<void> delete(AuthScope scope) => write(scope, null);
}

class SessionsFake implements ChargeSessionRepository {
  final targets = <ChargeSessionTarget>[];
  final gates = <Completer<ChargeProgress>>[];
  bool delayed = false, denied = false;
  int cancellations = 0;
  @override
  ChargeSessionRead<ChargeProgress> progress(ChargeSessionTarget target) {
    targets.add(target);
    final gate = Completer<ChargeProgress>();
    gates.add(gate);
    if (!delayed) {
      if (denied) {
        gate.completeError(
          const ChargeSessionException(ChargeSessionIssue.unavailable),
        );
      } else {
        gate.complete(fixture.progress());
      }
    }
    return (
      result: gate.future,
      cancel: () {
        cancellations++;
      },
    );
  }

  @override
  ChargeSessionRead<PostedChargeStatement> statement(
    ChargeSessionTarget target,
  ) => throw StateError('No statement writes');
  @override
  Future<ChargeStopOutcome> stop(
    ChargeSessionTarget target,
    String key, {
    required bool recovering,
  }) => throw StateError('No stop commands');
}

class LedgerFake implements SessionNoticeLedger {
  final memory = SessionNoticeMemory();
  @override
  Future<bool> claim(String account, SessionNotice notice) async =>
      memory.claimRemote(account, notice);
}

Future<void> flush() async {
  for (var i = 0; i < 8; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}
