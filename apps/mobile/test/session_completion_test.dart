import 'dart:async';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/charging/application/session_completion_controller.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/charging/domain/completion_alerts.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter_test/flutter_test.dart';
import 't146_session_fixture.dart' as fixture;

const owner = AuthScope(principalId: '7', generation: 1);
const target = (scope: owner, id: '78');

class Alerts implements CompletionAlerts {
  int preparations = 0, claims = 0, shows = 0, accepted = 0;
  bool enabled = true, showDespitePause = false, failClaim = false;
  final keys = <String>{};
  final titles = <String>[];
  Completer<void>? permission;
  Completer<int?>? claimGate;
  Completer<bool>? showGate;
  @override
  Future<void> prepare(bool Function() current) async {
    preparations++;
    await permission?.future;
  }

  @override
  Future<int?> claim(String account, String session) async {
    claims++;
    if (failClaim) throw StateError('Storage unavailable');
    if (claimGate != null) return claimGate!.future;
    return keys.add('$account/$session') ? 254 + claims : null;
  }

  @override
  Future<bool> show(
    int id,
    String title,
    String body,
    bool Function() current,
  ) async {
    shows++;
    titles.add(title);
    final result = showGate == null ? enabled : await showGate!.future;
    if (result && (current() || showDespitePause)) {
      accepted++;
      return true;
    }
    return false;
  }
}

class Sessions implements ChargeSessionRepository {
  int reads = 0, cancels = 0;
  ChargeProgress next = fixture.progress();
  ChargeSessionIssue? error;
  Completer<ChargeProgress>? gate;
  @override
  ChargeSessionRead<ChargeProgress> progress(ChargeSessionTarget target) {
    reads++;
    return (
      cancel: () {
        cancels++;
      },
      result:
          gate?.future ??
          (error == null
              ? Future.value(next)
              : Future.error(ChargeSessionException(error!))),
    );
  }

  @override
  Future<ChargeStopOutcome> stop(
    ChargeSessionTarget t,
    String k, {
    required bool recovering,
  }) => throw StateError('No commands');
  @override
  ChargeSessionRead<PostedChargeStatement> statement(ChargeSessionTarget t) =>
      throw StateError('No settlement');
}

SessionCompletionController controller(
  Sessions sessions,
  Alerts alerts, {
  AuthScope scope = owner,
  bool Function()? current,
  AppLanguage language = AppLanguage.vietnamese,
}) => SessionCompletionController(
  sessions,
  alerts,
  scope,
  isCurrent: current ?? () => true,
  copy: () => AppCopy(language),
);
ChargeProgress ended({
  SessionOrigin origin = SessionOrigin.rfid,
  SessionState status = SessionState.closed,
  int? meter = 1400,
}) => fixture.progress(origin: origin, status: status, meterStop: meter);
void main() {
  testWidgets('idle account has no reads, permission prompts or timers', (
    tester,
  ) async {
    final repo = Sessions(), alerts = Alerts(), c = controller(repo, alerts);
    c.setVisible(true);
    await tester.pump(const Duration(minutes: 5));
    expect(repo.reads, 0);
    expect(alerts.preparations, 0);
    c.dispose();
  });
  testWidgets('initial terminal/history and missing final meter never notify', (
    tester,
  ) async {
    final repo = Sessions(), alerts = Alerts(), c = controller(repo, alerts);
    c.setVisible(true);
    c.setProgressVisible('78', true);
    c.observeProgress(target, ended());
    await tester.pump();
    expect(alerts.claims, 0);
    c.observeProgress(target, fixture.progress(status: SessionState.stopping));
    await tester.pump();
    for (final status in [
      SessionState.stopping,
      SessionState.closed,
      SessionState.review,
      SessionState.failed,
    ]) {
      c.observeProgress(target, ended(status: status, meter: null));
      await tester.pump();
    }
    expect(repo.reads, 0);
    expect(alerts.claims, 0);
    c.dispose();
  });
  testWidgets(
    'screen progress is reused; handled sessions are never refetched',
    (tester) async {
      final repo = Sessions(), alerts = Alerts(), c = controller(repo, alerts);
      c.setVisible(true);
      c.setProgressVisible('78', true);
      c.observeProgress(target, fixture.progress());
      await tester.pump();
      await tester.pump(const Duration(seconds: 30));
      expect(repo.reads, 0);
      c.observeProgress(target, ended());
      await tester.pump();
      expect(alerts.accepted, 1);
      expect(alerts.claims, 1);
      c.setProgressVisible('78', false);
      c.observeActive([fixture.summary(owner)]);
      c.observeProgress(target, ended());
      await tester.pump(const Duration(minutes: 2));
      expect(repo.reads, 0);
      expect(alerts.accepted, 1);
      c.dispose();
    },
  );
  testWidgets(
    'known offscreen session polls progress only and confirms REST end',
    (tester) async {
      final repo = Sessions(), alerts = Alerts(), c = controller(repo, alerts);
      c.setVisible(true);
      c.observeActive([fixture.summary(owner)]);
      await tester.pump();
      expect(repo.reads, 1);
      repo.next = ended();
      await tester.pump(const Duration(seconds: 5));
      expect(alerts.accepted, 1);
      final count = repo.reads;
      await tester.pump(const Duration(minutes: 2));
      expect(repo.reads, count);
      c.dispose();
    },
  );
  testWidgets(
    'permanently inaccessible or repeatedly failing items stop polling',
    (tester) async {
      for (final issue in ChargeSessionIssue.values) {
        final repo = Sessions()..error = issue;
        final alerts = Alerts(), c = controller(repo, alerts);
        c.setVisible(true);
        c.observeActive([fixture.summary(owner)]);
        await tester.pump();
        for (var i = 0; i < 5; i++) {
          await tester.pump(const Duration(seconds: 5));
        }
        final count = repo.reads;
        expect(count, issue == ChargeSessionIssue.unavailable ? 1 : 3);
        c.observeActive([fixture.summary(owner)]);
        await tester.pump(const Duration(minutes: 2));
        expect(repo.reads, count);
        expect(alerts.accepted, 0);
        c.dispose();
      }
    },
  );
  testWidgets('permission await is guarded after account changes', (
    tester,
  ) async {
    var current = true;
    final repo = Sessions(), alerts = Alerts()..permission = Completer<void>();
    final c = controller(repo, alerts, current: () => current);
    c.setVisible(true);
    c.trackStarted('78');
    await tester.pump();
    expect(alerts.preparations, 1);
    current = false;
    c.setVisible(false);
    alerts.permission!.complete();
    await tester.pump();
    expect(repo.reads, 0);
    expect(alerts.claims, 0);
    expect(alerts.shows, 0);
    c.dispose();
  });
  testWidgets(
    'pause during durable claim keeps confirmed notification queued',
    (tester) async {
      final repo = Sessions(), alerts = Alerts()..claimGate = Completer<int?>();
      final c = controller(repo, alerts);
      c.setVisible(true);
      c.setProgressVisible('78', true);
      c.observeProgress(target, fixture.progress());
      await tester.pump();
      c.observeProgress(target, ended());
      await tester.pump();
      expect(alerts.claims, 1);
      c.setVisible(false);
      alerts.claimGate!.complete(99);
      await tester.pump();
      expect(alerts.shows, 0);
      c.setVisible(true);
      await tester.pump();
      expect(alerts.claims, 1);
      expect(alerts.accepted, 1);
      c.dispose();
    },
  );
  for (final acceptedBeforePause in [false, true]) {
    testWidgets(
      'pause during show is recovered without duplicate: accepted=$acceptedBeforePause',
      (tester) async {
        final repo = Sessions(),
            alerts = Alerts()
              ..showGate = Completer<bool>()
              ..showDespitePause = acceptedBeforePause;
        final c = controller(repo, alerts);
        c.setVisible(true);
        c.setProgressVisible('78', true);
        c.observeProgress(target, fixture.progress());
        await tester.pump();
        c.observeProgress(target, ended());
        await tester.pump();
        expect(alerts.shows, 1);
        c.setVisible(false);
        alerts.showGate!.complete(true);
        await tester.pump();
        alerts.showGate = null;
        c.setVisible(true);
        await tester.pump();
        expect(alerts.accepted, 1);
        expect(alerts.shows, acceptedBeforePause ? 1 : 2);
        expect(alerts.claims, 1);
        c.dispose();
      },
    );
  }
  testWidgets(
    'native failure uses fallback once; durable key is per account/session',
    (tester) async {
      final alerts = Alerts()..enabled = false;
      for (final scope in [
        owner,
        owner,
        const AuthScope(principalId: '8', generation: 2),
      ]) {
        final c = controller(Sessions(), alerts, scope: scope);
        c.setVisible(true);
        c.setProgressVisible('78', true);
        final t = (scope: scope, id: '78');
        c.observeProgress(t, fixture.progress());
        await tester.pump();
        c.observeProgress(t, ended());
        await tester.pump();
        if (alerts.keys.length == 1 && alerts.claims == 2) {
          expect(c.fallback, isFalse);
        } else {
          expect(c.fallback, isTrue);
          c.dismiss();
          expect(c.fallback, isFalse);
        }
        c.dispose();
      }
      expect(alerts.shows, 2);
    },
  );
  testWidgets('late progress after disposal cannot notify', (tester) async {
    final repo = Sessions()..gate = Completer<ChargeProgress>();
    final alerts = Alerts(), c = controller(repo, alerts);
    c.setVisible(true);
    c.observeActive([fixture.summary(owner)]);
    await tester.pump();
    c.dispose();
    repo.gate!.complete(ended());
    await tester.pump();
    expect(alerts.claims, 0);
    expect(repo.cancels, 1);
  });
  testWidgets(
    'REST review/failed with final meter retain confirmsEnd semantics',
    (tester) async {
      for (final status in [SessionState.review, SessionState.failed]) {
        final repo = Sessions(),
            alerts = Alerts(),
            c = controller(repo, alerts);
        c.setVisible(true);
        c.setProgressVisible('78', true);
        c.observeProgress(target, fixture.progress());
        await tester.pump();
        c.observeProgress(target, ended(status: status));
        await tester.pump();
        expect(alerts.accepted, 1);
        c.dispose();
      }
    },
  );
}
