import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../app/router.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/auth_scope.dart';
import '../domain/charge_session.dart';
import '../domain/charging.dart';
import '../domain/push_notifications.dart';
import '../domain/session_notice.dart';
import 'charge_session_controller.dart';

final sessionNoticeMemoryProvider = Provider<SessionNoticeMemory>(
  (ref) => SessionNoticeMemory(),
);
final pushMessagingProvider = Provider<PushMessaging?>((ref) => null);
final pushDeviceRepositoryProvider = Provider<PushDeviceRepository>(
  (ref) => throw StateError('Configure push devices in ApiApp.'),
);
final sessionNoticeLedgerProvider = Provider<SessionNoticeLedger>(
  (ref) => throw StateError('Configure notice storage in ApiApp.'),
);
final pushNotificationsProvider = Provider<PushNotificationsController?>((ref) {
  final messaging = ref.watch(pushMessagingProvider);
  if (messaging == null) return null;
  final controller = PushNotificationsController(
    messaging,
    ref.watch(pushDeviceRepositoryProvider),
    ref.watch(chargeSessionRepositoryProvider),
    ref.watch(sessionNoticeLedgerProvider),
    open: (target) {
      if (ref.read(authScopeProvider) != target.scope ||
          !ref.read(noticeChargeSessionProvider.notifier).select(target)) {
        return false;
      }
      ref.read(routerProvider).go('/history/session');
      return true;
    },
  );
  ref.listen(
    authScopeProvider,
    (_, next) => controller.setScope(next == signedOutScope ? null : next),
    fireImmediately: true,
  );
  ref.onDispose(controller.dispose);
  return controller;
});

class _Tap {
  _Tap(this.notice, this.owner);
  final SessionNotice notice;
  AuthScope? owner;
}

class PushNotificationsController extends ChangeNotifier {
  PushNotificationsController(
    this.messaging,
    this.devices,
    this.sessions,
    this.ledger, {
    required this.open,
  });
  final PushMessaging messaging;
  final PushDeviceRepository devices;
  final ChargeSessionRepository sessions;
  final SessionNoticeLedger ledger;
  final bool Function(ChargeSessionTarget) open;
  final _subscriptions = <StreamSubscription<dynamic>>[];
  final _reads = <void Function()>{};
  final _receiving = <String>{}, _opened = <String>{};
  AuthScope? _scope;
  String? _fid;
  _Tap? _tap;
  void Function()? _registrationCancel;
  int _generation = 0,
      _revision = 0,
      _accountBoundary = 0,
      _noticeGeneration = 0;
  Object? _lastSync;
  bool _disposed = false,
      _started = false,
      _foreground = true,
      _syncing = false,
      _again = false,
      _needFid = true,
      _opening = false,
      _authenticatedBefore = false;
  bool ready = false,
      enabled = true,
      authorized = false,
      settingsBusy = false,
      registrationFailed = false,
      openFailed = false;
  SessionNotice? banner;
  bool get warning => ready && (!enabled || !authorized);
  bool _current(int generation, AuthScope owner) =>
      !_disposed && _foreground && generation == _generation && _scope == owner;
  void _notify() {
    if (!_disposed) notifyListeners();
  }

  Future<void> start() async {
    if (_started || _disposed) return;
    _started = true;
    _subscriptions.add(
      messaging.registered.listen((fid) {
        if (_disposed || !RegExp(r'^[A-Za-z0-9_:.-]{10,1024}$').hasMatch(fid)) {
          return;
        }
        if (_fid != null && _fid != fid) _revision++;
        _fid = fid;
        _again = true;
        unawaited(_sync());
      }, onError: (Object _) {}),
    );
    _subscriptions.add(
      messaging.messages.listen(
        (notice) => unawaited(_receive(notice)),
        onError: (Object _) {},
      ),
    );
    _subscriptions.add(
      messaging.opened.listen(
        (notice) => _queueTap(notice),
        onError: (Object _) {},
      ),
    );
    final boundary = _accountBoundary, initialOwner = _scope;
    try {
      ready = await messaging.initialize();
      if (_disposed || !ready) return;
      refreshRegistration();
      try {
        final initial = await messaging.initialMessage();
        if (!_disposed &&
            boundary == _accountBoundary &&
            (initialOwner == null || initialOwner == _scope) &&
            initial != null) {
          _queueTap(initial, initial: true);
        }
      } catch (_) {
        /* Initial-message failure does not disable registration. */
      }
      if (!_disposed) {
        unawaited(_drainTap());
        _notify();
      }
    } catch (_) {
      if (!_disposed) {
        ready = false;
        _notify();
      }
    }
  }

  void setScope(AuthScope? scope) {
    if (_disposed || scope == _scope) return;
    final previous = _scope;
    if (previous != null) _accountBoundary++;
    _scope = scope;
    _generation++;
    _registrationCancel?.call();
    for (final cancel in _reads.toList()) {
      cancel();
    }
    banner = null;
    openFailed = false;
    registrationFailed = false;
    // A cold-launch tap may bind once to the first login; it never follows account switches.
    if (previous != null || (_tap?.owner != null && _tap?.owner != scope)) {
      _tap = null;
    }
    if (scope != null) {
      _tap?.owner = scope;
      _authenticatedBefore = true;
    }
    _lastSync = null;
    refreshRegistration();
    unawaited(_drainTap());
  }

  void setVisible(bool foreground) {
    if (_disposed || foreground == _foreground) return;
    _foreground = foreground;
    _generation++;
    if (!foreground) {
      _registrationCancel?.call();
      for (final cancel in _reads.toList()) {
        cancel();
      }
    } else {
      refreshRegistration();
      unawaited(_drainTap());
    }
  }

  void refreshRegistration() {
    if (_disposed) return;
    _revision++;
    _needFid = true;
    _again = true;
    unawaited(_sync());
  }

  Future<void> _sync() async {
    if (_syncing || !ready || _disposed || !_foreground || _scope == null) {
      return;
    }
    _syncing = true;
    try {
      while (_again && !_disposed && _foreground && _scope != null) {
        _again = false;
        final owner = _scope!, generation = _generation, revision = _revision;
        try {
          final settings = await messaging.settings();
          if (!_current(generation, owner) || revision != _revision) continue;
          enabled = settings.enabled;
          authorized = settings.authorized;
          _notify();
          if (enabled && authorized && _needFid) {
            _needFid = false;
            await messaging.register().timeout(const Duration(seconds: 12));
            if (!_current(generation, owner) || revision != _revision) continue;
          }
          final fid = enabled && authorized ? _fid : null;
          if (enabled && authorized && fid == null) continue;
          final identity = (owner, revision, fid);
          if (_lastSync == identity) continue;
          final request = fid == null
              ? devices.delete(owner)
              : devices.put(owner, fid);
          _registrationCancel = request.cancel;
          await request.result;
          if (!_current(generation, owner)) continue;
          _lastSync = identity;
          registrationFailed = false;
        } catch (_) {
          if (_current(generation, owner)) registrationFailed = true;
        } finally {
          _registrationCancel = null;
        }
        if (_current(generation, owner)) _notify();
      }
    } finally {
      _syncing = false;
    }
  }

  Future<void> setEnabled(bool value) async {
    final owner = _scope, generation = _generation;
    if (!ready || settingsBusy || owner == null || !_foreground) return;
    settingsBusy = true;
    enabled = value;
    _noticeGeneration++;
    _revision++;
    _registrationCancel?.call();
    _notify();
    try {
      await messaging.setEnabled(value);
      if (!_current(generation, owner)) return;
      enabled = value;
      if (value) {
        await messaging.requestPermission(() => _current(generation, owner));
      }
      if (_current(generation, owner)) refreshRegistration();
    } catch (_) {
      if (_current(generation, owner)) registrationFailed = true;
    } finally {
      settingsBusy = false;
      _notify();
    }
  }

  Future<void> openSettings() async {
    if (!ready || _disposed) return;
    try {
      await messaging.openSettings();
    } catch (_) {}
  }

  String _identity(AuthScope owner, SessionNotice notice) =>
      '${owner.principalId}/${owner.generation}/${notice.sessionId}/${notice.key}';
  String _alias(AuthScope owner, SessionNotice notice) =>
      '${owner.principalId}/${owner.generation}/${notice.sessionId}/${notice.noticeKey}';

  Future<void> _receive(SessionNotice notice) async {
    final owner = _scope,
        generation = _generation,
        noticeGeneration = _noticeGeneration;
    if (owner == null ||
        !enabled ||
        !authorized ||
        !_current(generation, owner)) {
      return;
    }
    final key = _identity(owner, notice);
    if (!_receiving.add(key)) return;
    void Function()? cancel;
    try {
      final request = sessions.progress((scope: owner, id: notice.sessionId));
      cancel = request.cancel;
      _reads.add(cancel);
      await request.result;
      if (!_current(generation, owner) ||
          !enabled ||
          !authorized ||
          noticeGeneration != _noticeGeneration) {
        return;
      }
      final claimed = await ledger.claim(owner.principalId, notice);
      if (!_current(generation, owner) ||
          !claimed ||
          !enabled ||
          !authorized ||
          noticeGeneration != _noticeGeneration) {
        return;
      }
      banner = notice;
      openFailed = false;
      _notify();
    } catch (_) {
      // A failed ownership read never reveals or routes the notification.
    } finally {
      if (cancel != null) _reads.remove(cancel);
      _receiving.remove(key);
    }
  }

  void openBanner() {
    final notice = banner;
    if (notice != null) _queueTap(notice);
  }

  void dismiss() {
    banner = null;
    openFailed = false;
    _notify();
  }

  void _queueTap(SessionNotice notice, {bool initial = false}) {
    if (_disposed || (_scope == null && (!initial || _authenticatedBefore))) {
      return;
    }
    final owner = _scope;
    if (owner != null &&
        (_opened.contains(_identity(owner, notice)) ||
            _opened.contains(_alias(owner, notice)))) {
      _opened.add(_identity(owner, notice));
      _opened.add(_alias(owner, notice));
      return;
    }
    if (_tap != null &&
        _tap!.notice.sessionId == notice.sessionId &&
        _tap!.notice.key == notice.key) {
      return;
    }
    _tap = _Tap(notice, owner);
    unawaited(_drainTap());
  }

  Future<void> _drainTap() async {
    if (_opening ||
        !ready ||
        _disposed ||
        !_foreground ||
        _scope == null ||
        _tap == null) {
      return;
    }
    _opening = true;
    final tap = _tap!, owner = _scope!, generation = _generation;
    tap.owner ??= owner;
    void Function()? cancel;
    try {
      if (tap.owner != owner) {
        _tap = null;
        return;
      }
      final target = (scope: owner, id: tap.notice.sessionId);
      final request = sessions.progress(target);
      cancel = request.cancel;
      _reads.add(cancel);
      final progress = await request.result;
      if (!_current(generation, owner) || !identical(_tap, tap)) return;
      if (progress.origin != SessionOrigin.appQr &&
          progress.origin != SessionOrigin.rfid) {
        _tap = null;
        return;
      }
      try {
        await ledger.claim(owner.principalId, tap.notice);
      } catch (_) {}
      if (!_current(generation, owner) || !identical(_tap, tap)) return;
      if (open(target)) {
        _opened.add(_identity(owner, tap.notice));
        _opened.add(_alias(owner, tap.notice));
        banner = null;
        openFailed = false;
      } else {
        banner = tap.notice;
        openFailed = true;
      }
      _tap = null;
      _notify();
    } catch (_) {
      if (_current(generation, owner) && identical(_tap, tap)) {
        _tap = null;
        openFailed = true;
        _notify();
      }
    } finally {
      if (cancel != null) _reads.remove(cancel);
      _opening = false;
      if (!_disposed && _foreground && _tap != null) unawaited(_drainTap());
    }
  }

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    _registrationCancel?.call();
    for (final cancel in _reads.toList()) {
      cancel();
    }
    for (final subscription in _subscriptions) {
      unawaited(subscription.cancel());
    }
    messaging.dispose();
    super.dispose();
  }
}
