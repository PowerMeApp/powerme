import '../features/charging/presentation/push_notifications_observer.dart';
import '../features/charging/presentation/session_completion_observer.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/theme/powerme_theme.dart';
import 'router.dart';

class PowerMeApp extends ConsumerWidget {
  const PowerMeApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => MaterialApp.router(
    title: 'PowerMe',
    debugShowCheckedModeBanner: false,
    theme: powerMeTheme(),
    builder: (context, child) => PushNotificationsObserver(
      child: SessionCompletionObserver(child: child ?? const SizedBox.shrink()),
    ),
    routerConfig: ref.watch(routerProvider),
  );
}
