import '../domain/session_notice.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import '../domain/completion_alerts.dart';
import 'completion_support_stub.dart'
    if (dart.library.io) 'completion_support_io.dart';

CompletionAlerts? nativeCompletionAlerts({
  void Function()? onPermissionChanged,
  SessionNoticeMemory? memory,
}) => completionSupported
    ? LocalCompletionAlerts(
        onPermissionChanged: onPermissionChanged,
        memory: memory,
      )
    : null;

class LocalCompletionAlerts implements CompletionAlerts {
  LocalCompletionAlerts({
    FlutterLocalNotificationsPlugin? plugin,
    this.onPermissionChanged,
    this.memory,
    this.storage = const MethodChannel('powerme/session_completion'),
  }) : _plugin = plugin ?? FlutterLocalNotificationsPlugin();
  final FlutterLocalNotificationsPlugin _plugin;
  final MethodChannel storage;
  final void Function()? onPermissionChanged;
  final SessionNoticeMemory? memory;
  Future<void>? _initializing;
  static const channelId = 'charging_session_end_v1';
  Future<void> _initialize() =>
      _initializing ??= _init().catchError((Object error) {
        _initializing = null;
        throw error;
      });
  Future<void> _init() async {
    final result = await _plugin.initialize(
      settings: const InitializationSettings(
        android: AndroidInitializationSettings('ic_stat_charge_complete'),
        iOS: DarwinInitializationSettings(
          requestAlertPermission: false,
          requestBadgePermission: false,
          requestSoundPermission: false,
        ),
      ),
    );
    if (result != true) throw StateError('Notifications unavailable');
    await _plugin
        .resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin
        >()
        ?.createNotificationChannel(
          const AndroidNotificationChannel(
            channelId,
            'PowerMe · Phiên sạc / Charging',
            importance: Importance.defaultImportance,
          ),
        );
  }

  @override
  Future<void> prepare(bool Function() isCurrent) async {
    await _initialize();
    if (!isCurrent()) return;
    if (defaultTargetPlatform == TargetPlatform.android) {
      final settings = await storage.invokeMapMethod<String, dynamic>(
        'pushSettings',
      );
      if (settings?['enabled'] == false || !isCurrent()) return;
    }
    final first = await storage.invokeMethod<bool>('permissionOnce');
    if (first != true || !isCurrent()) return;
    if (defaultTargetPlatform == TargetPlatform.android) {
      final android = _plugin
          .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin
          >();
      if (await android?.areNotificationsEnabled() != true && isCurrent()) {
        await android?.requestNotificationsPermission();
      }
    } else if (defaultTargetPlatform == TargetPlatform.iOS && isCurrent()) {
      await _plugin
          .resolvePlatformSpecificImplementation<
            IOSFlutterLocalNotificationsPlugin
          >()
          ?.requestPermissions(alert: true, sound: true);
    }
    if (isCurrent()) onPermissionChanged?.call();
  }

  @override
  Future<int?> claim(String accountId, String sessionId) async {
    if (memory?.claimLocal(accountId, sessionId) == false) return null;
    return storage.invokeMethod<int>('claim', {
      'account': accountId,
      'session': sessionId,
    });
  }

  @override
  Future<bool> show(
    int id,
    String title,
    String body,
    bool Function() isCurrent,
  ) async {
    try {
      await _initialize();
      if (!isCurrent()) return false;
      if (defaultTargetPlatform == TargetPlatform.android) {
        final settings = await storage.invokeMapMethod<String, dynamic>(
          'pushSettings',
        );
        if (settings?['enabled'] == false || !isCurrent()) return false;
        final android = _plugin
            .resolvePlatformSpecificImplementation<
              AndroidFlutterLocalNotificationsPlugin
            >();
        if (await android?.areNotificationsEnabled() != true) return false;
        final channels = await android?.getNotificationChannels();
        if (channels == null ||
            (channels.isNotEmpty &&
                !channels.any(
                  (c) => c.id == channelId && c.importance != Importance.none,
                ))) {
          return false;
        }
      } else if (defaultTargetPlatform == TargetPlatform.iOS) {
        final permissions = await _plugin
            .resolvePlatformSpecificImplementation<
              IOSFlutterLocalNotificationsPlugin
            >()
            ?.checkPermissions();
        if (permissions?.isEnabled != true ||
            permissions?.isAlertEnabled != true) {
          return false;
        }
      } else {
        return false;
      }
      if (!isCurrent()) return false;
      await _plugin.show(
        id: id,
        title: title,
        body: body,
        notificationDetails: const NotificationDetails(
          android: AndroidNotificationDetails(
            channelId,
            'PowerMe · Phiên sạc / Charging',
            icon: 'ic_stat_charge_complete',
            importance: Importance.defaultImportance,
            visibility: NotificationVisibility.private,
          ),
          iOS: DarwinNotificationDetails(
            presentAlert: true,
            presentBanner: true,
            presentList: true,
            presentSound: true,
            presentBadge: false,
          ),
        ),
      );
      return true;
    } catch (_) {
      return false;
    }
  }
}
