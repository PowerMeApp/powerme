import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/l10n/app_copy.dart';
import '../../profile/application/profile_controller.dart';
import '../application/push_notifications_controller.dart';
import '../domain/session_notice.dart';

String noticeTitle(SessionNoticeKind kind, AppCopy copy) => switch (kind) {
  SessionNoticeKind.targetSocReached => copy.text(
    'Đã đạt mức pin đặt trước',
    'Target battery level reached',
  ),
  SessionNoticeKind.chargingEnded => copy.text(
    'Trụ báo ngừng sạc',
    'Charger reported charging ended',
  ),
  SessionNoticeKind.idleGraceEnding => copy.text(
    'Sắp hết thời gian miễn phí',
    'Idle grace period ending',
  ),
  SessionNoticeKind.idleFeeStarted => copy.text(
    'Bắt đầu tính phí chiếm chỗ',
    'Idle fee started',
  ),
};

class PushNotificationsObserver extends ConsumerStatefulWidget {
  const PushNotificationsObserver({super.key, required this.child});
  final Widget child;
  @override
  ConsumerState<PushNotificationsObserver> createState() =>
      _PushNotificationsObserverState();
}

class _PushNotificationsObserverState
    extends ConsumerState<PushNotificationsObserver>
    with WidgetsBindingObserver {
  PushNotificationsController? _controller;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _controller = ref.read(pushNotificationsProvider);
      _controller?.setVisible(
        WidgetsBinding.instance.lifecycleState == null ||
            WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed,
      );
      _controller?.start();
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) =>
      _controller?.setVisible(state == AppLifecycleState.resumed);
  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = ref.watch(pushNotificationsProvider);
    if (controller == null) return widget.child;
    final copy = AppCopy(ref.watch(profileControllerProvider).profile.language);
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) => Stack(
        fit: StackFit.expand,
        children: [
          widget.child,
          if (controller.banner != null || controller.openFailed)
            Align(
              alignment: Alignment.topCenter,
              child: SafeArea(
                bottom: false,
                child: MaterialBanner(
                  key: const Key('push-session-banner'),
                  content: Text(
                    controller.openFailed
                        ? copy.text(
                            'Chưa mở được phiên. Hãy hoàn tất yêu cầu sạc hiện tại hoặc kiểm tra lại trong Lịch sử sạc.',
                            'The session could not be opened. Resolve your current charging request or check Charging history.',
                          )
                        : '${noticeTitle(controller.banner!.kind, copy)}. ${copy.text('Mở phiên để xem trạng thái mới nhất. Phí vẫn áp dụng dù thông báo không tới.', 'Open the session for its latest status. Fees apply even if notifications are not delivered.')}',
                  ),
                  actions: [
                    if (controller.banner != null)
                      TextButton(
                        onPressed: controller.openBanner,
                        child: Text(copy.text('Xem phiên', 'View session')),
                      ),
                    TextButton(
                      onPressed: controller.dismiss,
                      child: Text(copy.text('Đóng', 'Dismiss')),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class PushNotificationSettings extends ConsumerWidget {
  const PushNotificationSettings({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.watch(pushNotificationsProvider);
    if (controller == null) return const SizedBox.shrink();
    final copy = AppCopy(ref.watch(profileControllerProvider).profile.language);
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        if (!controller.ready) return const SizedBox.shrink();
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SwitchListTile(
              key: const Key('push-notifications-enabled'),
              title: Text(
                copy.text('Thông báo phiên sạc', 'Charging notifications'),
              ),
              value: controller.enabled,
              onChanged: controller.settingsBusy ? null : controller.setEnabled,
            ),
            if (controller.warning) ...[
              Text(
                copy.text(
                  'Thông báo đang tắt hoặc bị chặn. Phí chiếm chỗ vẫn áp dụng dù không nhận thông báo.',
                  'Notifications are off or blocked. Idle fees still apply even if notifications are not received.',
                ),
              ),
              if (!controller.authorized)
                TextButton(
                  onPressed: controller.openSettings,
                  child: Text(
                    copy.text(
                      'Mở cài đặt thông báo',
                      'Open notification settings',
                    ),
                  ),
                ),
            ],
            if (controller.registrationFailed)
              Text(
                copy.text(
                  'Chưa đồng bộ được thông báo. Kiểm tra lại khi mở app; phí vẫn áp dụng.',
                  'Notifications could not be synced. Check again when reopening the app; fees still apply.',
                ),
              ),
          ],
        );
      },
    );
  }
}

class ChargingNotificationWarning extends ConsumerWidget {
  const ChargingNotificationWarning({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.watch(pushNotificationsProvider);
    if (controller == null) return const SizedBox.shrink();
    final copy = AppCopy(ref.watch(profileControllerProvider).profile.language);
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) => controller.warning
          ? Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Text(
                copy.text(
                  'Thông báo đang tắt hoặc bị chặn. Phí chiếm chỗ vẫn áp dụng.',
                  'Notifications are off or blocked. Idle fees still apply.',
                ),
                key: const Key('charging-notifications-warning'),
              ),
            )
          : const SizedBox.shrink(),
    );
  }
}
