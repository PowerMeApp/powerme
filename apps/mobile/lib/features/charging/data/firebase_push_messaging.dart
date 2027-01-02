import 'dart:async';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/services.dart';
import '../domain/push_notifications.dart';
import '../domain/session_notice.dart';
import 'local_completion_alerts.dart';
import 'push_support_stub.dart' if (dart.library.io) 'push_support_io.dart';

PushMessaging? nativePushMessaging() =>
    pushSupported ? FirebasePushMessaging() : null;

class FirebasePushMessaging implements PushMessaging {
  FirebasePushMessaging({
    this.storage = const MethodChannel('powerme/session_completion'),
  });
  final MethodChannel storage;
  final _registered = StreamController<String>.broadcast(sync: true);
  final _messages = StreamController<SessionNotice>.broadcast(sync: true);
  final _opened = StreamController<SessionNotice>.broadcast(sync: true);
  final _subscriptions = <StreamSubscription<dynamic>>[];
  FirebaseMessaging? _messaging;
  bool _disposed = false;
  @override
  Stream<String> get registered => _registered.stream;
  @override
  Stream<SessionNotice> get messages => _messages.stream;
  @override
  Stream<SessionNotice> get opened => _opened.stream;
  @override
  Future<bool> initialize() async {
    try {
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp().timeout(const Duration(seconds: 3));
      }
      if (_disposed) return false;
      final messaging = FirebaseMessaging.instance;
      _messaging = messaging;
      // FID callbacks must be listening before register(), including synchronous SDK events.
      _subscriptions.add(
        messaging.onRegistered.listen((fid) {
          if (!_disposed) _registered.add(fid);
        }, onError: (Object _) {}),
      );
      void forward(
        RemoteMessage message,
        StreamController<SessionNotice> target,
      ) {
        final notice = decodeSessionNotice(message.data);
        if (!_disposed && notice != null) target.add(notice);
      }

      _subscriptions.add(
        FirebaseMessaging.onMessage.listen(
          (message) => forward(message, _messages),
          onError: (Object _) {},
        ),
      );
      _subscriptions.add(
        FirebaseMessaging.onMessageOpenedApp.listen(
          (message) => forward(message, _opened),
          onError: (Object _) {},
        ),
      );
      return true;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<SessionNotice?> initialMessage() async {
    final message = await _messaging?.getInitialMessage();
    return message == null ? null : decodeSessionNotice(message.data);
  }

  @override
  Future<void> register() async {
    await _messaging?.register();
  }

  @override
  Future<PushSettings> settings() async {
    final data = await storage.invokeMapMethod<String, dynamic>('pushSettings');
    return (
      enabled: data?['enabled'] == true,
      authorized: data?['authorized'] == true,
    );
  }

  @override
  Future<void> setEnabled(bool value) =>
      storage.invokeMethod<void>('setPushEnabled', value);
  @override
  Future<void> requestPermission(bool Function() current) =>
      LocalCompletionAlerts().prepare(current);
  @override
  Future<void> openSettings() =>
      storage.invokeMethod<void>('openNotificationSettings');
  @override
  void dispose() {
    _disposed = true;
    for (final subscription in _subscriptions) {
      unawaited(subscription.cancel());
    }
    unawaited(_registered.close());
    unawaited(_messages.close());
    unawaited(_opened.close());
  }
}

class NativeSessionNoticeLedger implements SessionNoticeLedger {
  const NativeSessionNoticeLedger({
    this.storage = const MethodChannel('powerme/session_completion'),
    this.memory,
  });
  final MethodChannel storage;
  final SessionNoticeMemory? memory;
  @override
  Future<bool> claim(String account, SessionNotice notice) async {
    // Persist suppressed claims too, so native episode and alias state stays current.
    final memoryClaimed = memory?.claimRemote(account, notice) ?? true;
    bool nativeClaimed;
    try {
      nativeClaimed =
          await storage.invokeMethod<bool>('claimNotice', {
            'account': account,
            'session': notice.sessionId,
            'kind': notice.kind.wire,
            'key': notice.key,
            'notice': notice.noticeKey,
          }) ==
          true;
    } on MissingPluginException {
      // Platforms without the native ledger share the same process-level memory.
      return memoryClaimed;
    }
    return memoryClaimed && nativeClaimed;
  }
}
