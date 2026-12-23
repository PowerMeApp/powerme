import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/l10n/app_copy.dart';
import '../../auth/application/auth_controller.dart';
import '../../profile/application/profile_controller.dart';
import '../application/charge_start_controller.dart';
import '../application/session_completion_controller.dart';

class SessionCompletionObserver extends ConsumerWidget {
  const SessionCompletionObserver({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.watch(sessionCompletionProvider);
    if (controller == null) return child;
    return _AccountObserver(
      key: ValueKey(controller),
      controller: controller,
      child: child,
    );
  }
}

class _AccountObserver extends ConsumerStatefulWidget {
  const _AccountObserver({
    super.key,
    required this.controller,
    required this.child,
  });
  final SessionCompletionController controller;
  final Widget child;
  @override
  ConsumerState<_AccountObserver> createState() => _AccountObserverState();
}

class _AccountObserverState extends ConsumerState<_AccountObserver>
    with WidgetsBindingObserver {
  late final SessionCompletionController _controller;
  bool _foreground = true;
  @override
  void initState() {
    super.initState();
    final binding = WidgetsBinding.instance;
    binding.addObserver(this);
    _foreground =
        binding.lifecycleState == null ||
        binding.lifecycleState == AppLifecycleState.resumed;
    _controller = widget.controller;
    ref.listenManual(chargeStartProvider, (_, next) {
      if (next?.sessionTarget?.scope == _controller.scope &&
          next?.sessionEnded == false) {
        _controller.trackStarted(next!.sessionTarget!.id);
      }
    }, fireImmediately: true);
    ref.listenManual(authScopeProvider, (_, next) {
      if (next != _controller.scope) _controller.setVisible(false);
    });
    binding.addPostFrameCallback((_) {
      if (mounted) _controller.setVisible(_foreground);
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    _controller.setVisible(
      _foreground && ref.read(authScopeProvider) == _controller.scope,
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _controller.setVisible(false);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final text = AppCopy(ref.watch(profileControllerProvider).profile.language);
    return ListenableBuilder(
      listenable: _controller,
      builder: (context, _) => Stack(
        fit: StackFit.expand,
        children: [
          widget.child,
          if (_controller.fallback)
            Align(
              alignment: Alignment.topCenter,
              child: SafeArea(
                bottom: false,
                child: MaterialBanner(
                  key: const Key('session-completion-banner'),
                  leading: const Icon(Icons.ev_station_outlined),
                  content: Text(
                    text.text(
                      'Phiên sạc đã kết thúc tại trụ. Thông báo trên thiết bị chưa khả dụng; mở mục Phiên sạc để xem chi tiết.',
                      'Your session ended at the charger. Device notifications are unavailable; open Charging to view details.',
                    ),
                  ),
                  actions: [
                    TextButton(
                      onPressed: _controller.dismiss,
                      child: Text(text.text('Đóng', 'Dismiss')),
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
