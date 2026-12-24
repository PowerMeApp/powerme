import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/l10n/app_copy.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/auth_scope.dart';
import '../../profile/application/profile_controller.dart';
import '../domain/charge_session.dart';
import '../domain/charging.dart';
import '../domain/completion_alerts.dart';
import '../domain/owned_sessions.dart';
import 'charge_session_controller.dart';

final completionAlertsProvider = Provider<CompletionAlerts?>((ref) => null);
final sessionCompletionProvider =
    Provider.autoDispose<SessionCompletionController?>((ref) {
      final alerts = ref.watch(completionAlertsProvider);
      if (alerts == null) return null;
      final scope = ref.watch(authScopeProvider);
      if (scope == signedOutScope) return null;
      final controller = SessionCompletionController(
        ref.watch(chargeSessionRepositoryProvider),
        alerts,
        scope,
        isCurrent: () => ref.mounted && ref.read(authScopeProvider) == scope,
        copy: () =>
            AppCopy(ref.read(profileControllerProvider).profile.language),
      );
      ref.onDispose(controller.dispose);
      return controller;
    });

class _Observed {
  _Observed(this.origin);
  final SessionOrigin origin;
  DateTime? latest;
  int failures = 0;
}

class _Delivery {
  int? notificationId;
  bool claimFailed = false;
}

class SessionCompletionController extends ChangeNotifier {
  SessionCompletionController(
    this.sessions,
    this.alerts,
    this.scope, {
    required this.isCurrent,
    required this.copy,
  });
  final ChargeSessionRepository sessions;
  final CompletionAlerts alerts;
  final AuthScope scope;
  final bool Function() isCurrent;
  final AppCopy Function() copy;
  final _observed = <String, _Observed>{};
  final _pending = <String, _Delivery>{};
  final _handled = <String>{},
      _blocked = <String>{},
      _progressVisible = <String>{};
  Timer? _timer;
  void Function()? _cancel;
  String? _pollingId;
  int _generation = 0;
  bool _visible = false,
      _disposed = false,
      _busy = false,
      _again = false,
      _prepared = false;
  bool fallback = false;
  bool _current(int generation) =>
      !_disposed && _visible && generation == _generation && isCurrent();
  bool get _hasOffscreen => _observed.keys.any(
    (id) => !_progressVisible.contains(id) && !_pending.containsKey(id),
  );
  bool get _hasWork =>
      _pending.isNotEmpty ||
      _hasOffscreen ||
      (!_prepared && _observed.isNotEmpty);
  bool _live(SessionState status) => {
    SessionState.active,
    SessionState.paused,
    SessionState.stopping,
    SessionState.orphaned,
  }.contains(status);
  bool _supported(SessionOrigin? origin) =>
      origin == SessionOrigin.appQr || origin == SessionOrigin.rfid;
  void setVisible(bool visible) {
    if (_disposed || _visible == visible) return;
    _visible = visible;
    _generation++;
    _timer?.cancel();
    _cancel?.call();
    if (visible) refresh();
  }

  void observeActive(List<OwnedSessionSummary> items) {
    if (_disposed || !isCurrent()) return;
    for (final item in items) {
      if (identical(item.scope, scope) &&
          _supported(item.origin) &&
          _live(item.status) &&
          !_handled.contains(item.id) &&
          !_blocked.contains(item.id)) {
        _observed.putIfAbsent(item.id, () => _Observed(item.origin));
      }
    }
    refresh();
  }

  void trackStarted(String id) {
    if (_disposed ||
        !isCurrent() ||
        _handled.contains(id) ||
        _blocked.contains(id)) {
      return;
    }
    _observed.putIfAbsent(id, () => _Observed(SessionOrigin.appQr));
    refresh();
  }

  void setProgressVisible(String id, bool visible) {
    if (_disposed) return;
    if (visible) {
      _progressVisible.add(id);
      if (_pollingId == id) _cancel?.call();
    } else {
      _progressVisible.remove(id);
    }
    _timer?.cancel();
    refresh();
  }

  void observeProgress(ChargeSessionTarget target, ChargeProgress progress) {
    if (_disposed ||
        !isCurrent() ||
        target.scope != scope ||
        _handled.contains(target.id) ||
        !_supported(progress.origin)) {
      return;
    }
    final id = target.id;
    if (_live(progress.status) && progress.meterStopWh == null) {
      _blocked.remove(id);
      _observed.putIfAbsent(id, () => _Observed(progress.origin!));
    }
    final observed = _observed[id];
    if (observed == null ||
        progress.origin != observed.origin ||
        observed.latest?.isAfter(progress.updatedAt) == true) {
      return;
    }
    observed.latest = progress.updatedAt;
    observed.failures = 0;
    if (progress.confirmsEnd) _pending.putIfAbsent(id, _Delivery.new);
    refresh();
  }

  void dismiss() {
    fallback = false;
    notifyListeners();
  }

  void refresh() {
    if (!_visible || _disposed || !isCurrent() || !_hasWork) return;
    _timer?.cancel();
    if (_busy) {
      _again = true;
      return;
    }
    unawaited(_run());
  }

  Future<void> _run() async {
    if (!_visible || _disposed || _busy || !_hasWork) return;
    _busy = true;
    final generation = _generation;
    try {
      if (!_prepared && _observed.isNotEmpty) {
        _prepared = true;
        try {
          await alerts.prepare(() => _current(generation));
        } catch (_) {
          /* Completion keeps a fallback. */
        }
        // A permission sheet can pause the app or outlive the authenticated owner.
        if (!_current(generation)) {
          _prepared = false;
          return;
        }
      }
      for (final id in _pending.keys.toList()) {
        if (!_current(generation)) return;
        await _deliver(id, generation);
      }
      for (final id in _observed.keys.toList()) {
        if (!_current(generation)) return;
        if (_progressVisible.contains(id) ||
            _pending.containsKey(id) ||
            _handled.contains(id)) {
          continue;
        }
        final observed = _observed[id]!;
        final request = sessions.progress((scope: scope, id: id));
        _cancel = request.cancel;
        _pollingId = id;
        try {
          final progress = await request.result;
          if (!_current(generation)) return;
          if (_progressVisible.contains(id)) continue;
          if (progress.origin != observed.origin ||
              observed.latest?.isAfter(progress.updatedAt) == true) {
            continue;
          }
          observed.latest = progress.updatedAt;
          observed.failures = 0;
          if (progress.confirmsEnd) {
            _pending.putIfAbsent(id, _Delivery.new);
            await _deliver(id, generation);
          }
        } catch (error) {
          if (!_current(generation)) return;
          if (_progressVisible.contains(id)) continue;
          observed.failures++;
          if ((error is ChargeSessionException &&
                  error.issue == ChargeSessionIssue.unavailable) ||
              observed.failures >= 3) {
            _blocked.add(id);
            _observed.remove(id);
          }
        } finally {
          _cancel = null;
          _pollingId = null;
        }
      }
    } finally {
      _busy = false;
      if (!_disposed && _visible && isCurrent() && _hasWork) {
        if (_again || generation != _generation) {
          _again = false;
          refresh();
        } else if (_hasOffscreen) {
          _timer = Timer(const Duration(seconds: 5), refresh);
        }
      }
    }
  }

  void _finish(String id) {
    _handled.add(id);
    _observed.remove(id);
    _pending.remove(id);
  }

  Future<void> _deliver(String id, int generation) async {
    final delivery = _pending[id];
    if (delivery == null || !_current(generation)) return;
    try {
      if (delivery.notificationId == null && !delivery.claimFailed) {
        try {
          delivery.notificationId = await alerts.claim(scope.principalId, id);
        } catch (_) {
          delivery.claimFailed = true;
        }
        if (!_current(generation)) return;
        if (!delivery.claimFailed && delivery.notificationId == null) {
          _finish(id);
          return;
        }
      }
      if (!_current(generation)) return;
      final text = copy();
      var shown = false;
      if (!delivery.claimFailed) {
        try {
          shown = await alerts.show(
            delivery.notificationId!,
            text.text('Phiên sạc đã kết thúc', 'Charging session ended'),
            text.text(
              'Mở PowerMe để xem chi tiết phiên sạc.',
              'Open PowerMe to view session details.',
            ),
            () => _current(generation),
          );
        } catch (_) {
          delivery.claimFailed = true;
        }
      }
      // A completed native show is not repeated; an interrupted show stays queued.
      if (shown) {
        _finish(id);
        return;
      }
      if (!_current(generation)) return;
      _finish(id);
      fallback = true;
      notifyListeners();
    } catch (_) {
      delivery.claimFailed = true;
      if (_current(generation)) {
        _finish(id);
        fallback = true;
        notifyListeners();
      }
    }
  }

  @override
  void dispose() {
    setVisible(false);
    _disposed = true;
    super.dispose();
  }
}
