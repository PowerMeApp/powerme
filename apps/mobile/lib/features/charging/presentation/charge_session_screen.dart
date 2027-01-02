import 'push_notifications_observer.dart';
import 'dart:async';
import '../application/live_idle_notices_controller.dart';
import '../application/push_notifications_controller.dart';
import 'live_idle_panel.dart';
import '../application/session_completion_controller.dart';
import '../application/session_telemetry_controller.dart';
import 'session_telemetry_panel.dart';
import 'package:flutter/material.dart' hide ConnectionState;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/l10n/app_copy.dart';
import '../../../core/widgets/flow_page.dart';
import '../../profile/application/profile_controller.dart';
import '../application/charge_session_controller.dart';
import '../application/charge_start_controller.dart';
import '../domain/charge_session.dart';
import '../domain/charging.dart';
import 'charge_flow_visuals.dart';
import 'charge_session_navigation.dart';
import 'owned_session_card.dart';
import 'charge_session_readout.dart';
import 'charge_statement_card.dart';
import 'charge_stop_widgets.dart';

class ChargeSessionScreen extends ConsumerWidget {
  const ChargeSessionScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final target = ref.watch(confirmedChargeSessionProvider);
    final copy = AppCopy(ref.watch(profileControllerProvider).profile.language);
    if (target == null) {
      return ChargeFlowPage(
        title: copy.charging,
        backLocation: '/scan',
        backTooltip: copy.back,
        children: [Text(_unavailable(copy))],
      );
    }
    final canPop = context.canPop();
    return PopScope(
      canPop: canPop,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop || !canPop) {
          leaveChargeSession(ref, target);
          if (!didPop) context.go('/scan');
        }
      },
      child: _ChargeSessionView(
        key: ValueKey(target),
        target: target,
        copy: copy,
      ),
    );
  }
}

class _ChargeSessionView extends ConsumerStatefulWidget {
  const _ChargeSessionView({
    super.key,
    required this.target,
    required this.copy,
  });

  final ChargeSessionTarget target;
  final AppCopy copy;

  @override
  ConsumerState<_ChargeSessionView> createState() => _ChargeSessionViewState();
}

class _ChargeSessionViewState extends ConsumerState<_ChargeSessionView>
    with WidgetsBindingObserver {
  late final ChargeSessionController _controller;
  late final LiveIdleNoticesController _idleNotices;
  SessionCompletionController? _completion;
  late final SessionTelemetryController _telemetry;
  late bool _foreground;
  ModalRoute<dynamic>? _route;
  GoRouter? _router;
  bool _scheduled = false;
  bool _confirmingStop = false;

  @override
  void initState() {
    super.initState();
    final binding = WidgetsBinding.instance;
    binding.addObserver(this);
    _foreground =
        binding.lifecycleState == null ||
        binding.lifecycleState == AppLifecycleState.resumed;
    _completion = ref.read(sessionCompletionProvider);
    _idleNotices = LiveIdleNoticesController(
      widget.target,
      ref.read(sessionNoticeLedgerProvider),
      ref.read(sessionNoticeMemoryProvider),
      isCurrent: () => mounted && _visible,
    )..addListener(_telemetryChanged);
    _controller = ChargeSessionController(
      ref.read(chargeSessionRepositoryProvider),
      widget.target,
      startContext: ref.read(matchingChargeStartProvider)?.attempt.request,
      recordProgress: (target, progress) {
        if (!_visible || ref.read(confirmedChargeSessionProvider) != target) {
          return false;
        }
        final accepted =
            ref.read(chargeStartProvider)?.sessionTarget != target ||
            ref
                .read(chargeStartProvider.notifier)
                .recordProgress(target, progress);
        if (accepted) {
          unawaited(
            _idleNotices.observe(progress).then((_) {
              if (mounted && _visible) {
                _completion?.observeProgress(target, progress);
              }
            }),
          );
          ref
              .read(chargeStopProvider.notifier)
              .recordProgress(target, progress);
        }
        return accepted;
      },
    );
    _telemetry = SessionTelemetryController(
      ref.read(sessionTelemetryRepositoryProvider),
      widget.target,
    );
    _controller.addListener(_syncTelemetry);
    _telemetry.addListener(_telemetryChanged);
    ref.listenManual(confirmedChargeSessionProvider, (_, target) {
      if (target != widget.target) {
        _controller.setVisible(false);
        _telemetry.setVisible(false);
      }
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _route = ModalRoute.of(context);
    final router = GoRouter.of(context);
    if (_router != router) {
      _router?.routerDelegate.removeListener(_syncVisibility);
      _router = router;
      router.routerDelegate.addListener(_syncVisibility);
    }
    _syncVisibility();
  }

  bool get _visible {
    final routes = _router?.routerDelegate.currentConfiguration;
    return _foreground &&
        (_route?.isCurrent == true || _confirmingStop) &&
        routes != null &&
        routes.isNotEmpty &&
        (routes.last.matchedLocation == '/charge-session' ||
            routes.last.matchedLocation == '/history/session') &&
        ref.read(confirmedChargeSessionProvider) == widget.target;
  }

  void _telemetryChanged() {
    if (mounted) setState(() {});
  }

  void _syncTelemetry() {
    final progress = _controller.progress;
    _telemetry.setVisible(
      _visible &&
          _controller.progressIssue == null &&
          progress != null &&
          !progress.closed &&
          !progress.inReview &&
          progress.meterStopWh == null &&
          {
            SessionState.active,
            SessionState.paused,
            SessionState.stopping,
            SessionState.orphaned,
          }.contains(progress.status),
    );
  }

  void _syncVisibility() {
    _completion?.setProgressVisible(widget.target.id, _visible);
    if (!_visible) {
      _controller.setVisible(false);
      _telemetry.setVisible(false);
    } else if (!_scheduled) {
      _scheduled = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _scheduled = false;
        if (mounted && _visible) {
          _controller.setVisible(true);
          _syncTelemetry();
        }
      });
      WidgetsBinding.instance.ensureVisualUpdate();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    _syncVisibility();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _router?.routerDelegate.removeListener(_syncVisibility);
    _completion?.setProgressVisible(widget.target.id, false);
    _controller.removeListener(_syncTelemetry);
    _telemetry.removeListener(_telemetryChanged);
    _telemetry.dispose();
    _idleNotices.removeListener(_telemetryChanged);
    _idleNotices.dispose();
    _controller.dispose();
    super.dispose();
  }

  void _returnToScan() {
    leaveChargeSession(ref, widget.target);
    context.go('/scan');
  }

  Future<void> _requestStop({required bool retry}) async {
    if (_confirmingStop ||
        !_visible ||
        !_controller.canRequestStop(retry: retry)) {
      return;
    }
    if (!retry) {
      final copy = widget.copy;
      _confirmingStop = true;
      bool? confirmed;
      try {
        confirmed = await showModalBottomSheet<bool>(
          context: context,
          isScrollControlled: true,
          useSafeArea: true,
          showDragHandle: true,
          builder: (context) => Consumer(
            builder: (context, ref, _) {
              final sameSession =
                  ref.watch(confirmedChargeSessionProvider) == widget.target;
              return ListenableBuilder(
                listenable: _controller,
                builder: (context, _) => ChargeStopSheet(
                  copy: copy,
                  progress: sameSession ? _controller.progress : null,
                  canConfirm:
                      sameSession && _controller.canRequestStop(retry: false),
                  attempt: sameSession
                      ? ref.read(matchingChargeStartProvider)?.attempt
                      : null,
                ),
              );
            },
          ),
        );
      } finally {
        _confirmingStop = false;
        if (mounted) _syncVisibility();
      }
      if (confirmed != true || !mounted) return;
    }
    if (!_visible || !_controller.canRequestStop(retry: retry)) return;
    await ref
        .read(chargeStopProvider.notifier)
        .send(widget.target, retry: retry, progress: _controller.progress!);
    if (!mounted || !_visible) return;
    final stop = ref.read(currentChargeStopProvider);
    if (stop?.target == widget.target &&
        stop?.outcome == ChargeStopOutcome.alreadyEnded) {
      _controller.refreshProgress();
    }
  }

  @override
  Widget build(BuildContext context) {
    final stop = ref.watch(currentChargeStopProvider);
    final attempt = ref.watch(matchingChargeStartProvider)?.attempt;
    return ListenableBuilder(
      listenable: _controller,
      builder: (context, _) {
        final copy = widget.copy;
        final progress = _controller.progress;
        final selected = ref.read(selectedChargeSessionProvider);
        final summary = selected?.target == widget.target
            ? selected?.summary
            : null;
        final canRetry =
            stop?.outcome == ChargeStopOutcome.responseUnknown &&
            _controller.canRequestStop(retry: true);
        final canStop =
            (stop == null || stop.outcome == ChargeStopOutcome.rejected) &&
            _controller.canRequestStop(retry: false);
        final issue = _controller.progressIssue;
        final showTelemetry =
            progress != null &&
            !progress.closed &&
            !progress.confirmsEnd &&
            !progress.inReview &&
            progress.meterStopWh == null &&
            {
              SessionState.active,
              SessionState.paused,
              SessionState.stopping,
              SessionState.orphaned,
            }.contains(progress.status) &&
            _telemetry.repository != null;

        final useRestSoc =
            showTelemetry &&
            _telemetry.current?.soc == null &&
            issue == null &&
            progress.status == SessionState.active &&
            progress.connection == ConnectionState.online &&
            progress.quality == DataQuality.observed &&
            progress.evInfo?.socNow != null;

        final awaitingStopMeter =
            progress?.closed == true &&
            progress?.settlement == SettlementState.posted &&
            progress?.meterStopWh == null;
        final showAlreadyEnded =
            stop?.outcome == ChargeStopOutcome.alreadyEnded &&
            _controller.statement == null;
        final showStopStatus =
            stop != null &&
            stop.outcome != ChargeStopOutcome.alreadyEnded &&
            progress != null &&
            !progress.closed &&
            progress.meterStopWh == null &&
            progress.keepPolling;
        final waitingForStop =
            progress != null &&
            !progress.closed &&
            !progress.inReview &&
            progress.meterStopWh == null &&
            (progress.status == SessionState.stopping ||
                (showStopStatus && isChargeStopUnconfirmed(stop.outcome)));
        final showRing =
            progress != null &&
            !progress.inReview &&
            progress.meterStopWh == null &&
            (waitingForStop ||
                progress.status == SessionState.active ||
                progress.status == SessionState.paused);
        final secondarySummary = attempt == null && summary != null
            ? InfoCard(
                children: [
                  Text(
                    summary.siteName ??
                        copy.text('Chưa rõ trạm', 'Unknown station'),
                  ),
                  StatusBadge(sessionOriginLabel(summary.origin, copy)),
                  ValueLine(
                    copy.text('Xe', 'Vehicle'),
                    summary.vehicleLabel ??
                        copy.text('Chưa rõ xe', 'Unknown vehicle'),
                  ),
                  ValueLine(
                    copy.text('Mã phiên sạc', 'Session ID'),
                    summary.id,
                  ),
                ],
              )
            : null;
        return ChargeFlowPage(
          key: ValueKey(waitingForStop),
          title: copy.charging,
          backLocation: '/scan',
          backTooltip: copy.back,
          onBack: () {
            if (context.canPop()) {
              context.pop();
            } else {
              _returnToScan();
            }
          },
          action: canStop || canRetry
              ? FilledButton.tonalIcon(
                  key: Key(
                    canRetry ? 'retry-stop-charging' : 'request-stop-charging',
                  ),
                  style: canRetry ? null : chargeStopButtonStyle(context),
                  icon: Icon(
                    canRetry
                        ? Icons.refresh_rounded
                        : Icons.stop_circle_outlined,
                  ),
                  onPressed: () => _requestStop(retry: canRetry),
                  label: Text(
                    canRetry
                        ? copy.text(
                            'Gửi lại yêu cầu dừng',
                            'Retry stop request',
                          )
                        : copy.text('Dừng sạc', 'Stop charging'),
                  ),
                )
              : null,
          children: [
            if (progress?.idleFeeApplies != false)
              const ChargingNotificationWarning(),
            if (progress != null)
              LiveIdlePanel(
                idle: progress.idle,
                feeApplies: progress.idleFeeApplies,
                notice: _idleNotices.banner,
                fresh: _controller.idleFresh,
                elapsed: () => _controller.idleElapsed,
                copy: copy,
                dismiss: _idleNotices.dismiss,
              ),
            if (showAlreadyEnded)
              Semantics(
                liveRegion: true,
                child: Text(
                  chargeStopMessage(stop!.outcome, copy),
                  key: const Key('charge-session-msg30'),
                ),
              ),
            if ((!showRing || waitingForStop) && secondarySummary != null)
              secondarySummary,
            if (progress != null &&
                progress.origin != null &&
                progress.origin != SessionOrigin.appQr)
              Text(
                copy.text(
                  'Dừng phiên tại trụ',
                  'Stop the session at the charger',
                ),
              ),
            if (progress?.confirmsEnd == true &&
                (progress?.statementAvailable == false ||
                    (attempt == null && progress?.statementAvailable == null)))
              Text(
                copy.text(
                  'Bảng kê chưa có.',
                  'The statement is not available yet.',
                ),
              ),
            if (progress != null &&
                (waitingForStop || progress.closed || progress.confirmsEnd))
              chargeStopMilestones(stop, progress, copy),
            if (showRing)
              ChargeSessionReadout(
                copy: copy,
                progress: progress,
                waitingForStop: waitingForStop,
                hasStopRequest: stop != null,
                showSoc: !showTelemetry || useRestSoc,
              )
            else if (progress != null && _controller.statement == null)
              ChargeProgressCard(
                progress: progress,
                copy: copy,
                showSoc: !showTelemetry || useRestSoc,
              ),
            if (showTelemetry)
              SessionTelemetryPanel(
                controller: _telemetry,
                copy: copy,
                showSoc: !useRestSoc,
              ),
            if (issue != null)
              FailureNotice(switch (issue) {
                ChargeSessionIssue.unavailable => _unavailable(copy),
                ChargeSessionIssue.retry when progress != null => copy.text(
                  'Chưa cập nhật được. Đang hiển thị số liệu gần nhất.',
                  'Update unavailable. Showing the last reading.',
                ),
                ChargeSessionIssue.retry => copy.text(
                  'Chưa tải được tiến độ phiên sạc.',
                  'Charging progress is unavailable.',
                ),
              }),
            if (progress == null && issue == null)
              Text(
                copy.text('Đang tải tiến độ…', 'Loading charging progress…'),
              ),
            if (awaitingStopMeter && progress?.inReview != true)
              Text(
                copy.text(
                  'Chưa có chỉ số chốt để xác nhận bảng kê.',
                  'The final meter reading is unavailable.',
                ),
              ),
            if (showStopStatus && !waitingForStop)
              FailureNotice(chargeStopMessage(stop.outcome, copy)),
            if (waitingForStop) ...[
              if (showStopStatus)
                Semantics(
                  liveRegion: true,
                  child: Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: Text(
                      chargeStopMessage(stop.outcome, copy),
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ),
                ),
            ],
            if (showRing && !waitingForStop) ...[
              ChargeSessionMetrics(
                copy: copy,
                progress: progress,
                includeEnergy: false,
              ),
              const SizedBox(height: 16),
              ?secondarySummary,
              if (attempt != null)
                ChargeContextCard(
                  copy: copy,
                  connector: attempt.connector,
                  vehicle: attempt.vehicleLabel,
                ),
            ],
            if (showAlreadyEnded ||
                progress?.idle != null ||
                progress?.awaitingRfidSettlement == true ||
                issue != null ||
                progress?.inReview == true ||
                awaitingStopMeter ||
                waitingForStop)
              OutlinedButton(
                onPressed: _controller.reading
                    ? null
                    : _controller.refreshProgress,
                child: Text(copy.text('Thử cập nhật', 'Refresh progress')),
              ),
            if (waitingForStop) ...[
              const SizedBox(height: 16),
              if (attempt != null)
                ChargeContextCard(
                  copy: copy,
                  connector: attempt.connector,
                  vehicle: attempt.vehicleLabel,
                ),
              ChargeSessionMetrics(
                copy: copy,
                progress: progress,
                includeEnergy: true,
              ),
            ],
            if (progress?.statementEligible == true &&
                (attempt != null || progress?.statementAvailable == true))
              ChargeStatementCard(
                copy: copy,
                sessionId: widget.target.id,
                progress: progress,
                statement: _controller.statement,
                issue: _controller.statementIssue,
                retry: _controller.reading ? null : _controller.retryStatement,
              ),
            if (_controller.statement != null && progress != null)
              Card(
                child: ExpansionTile(
                  title: Text(
                    copy.text(
                      'Số liệu trước quyết toán',
                      'Pre-settlement readings',
                    ),
                  ),
                  children: [
                    ChargeProgressCard(
                      progress: progress,
                      copy: copy,
                      showSoc: !showTelemetry || useRestSoc,
                    ),
                  ],
                ),
              ),
            if (progress?.confirmsEnd == true) ...[
              const SizedBox(height: 16),
              FilledButton(
                key: const Key('charge-session-return-to-scan'),
                onPressed: _returnToScan,
                child: Text(copy.text('Về Quét QR', 'Back to QR scan')),
              ),
            ],
          ],
        );
      },
    );
  }
}

String _unavailable(AppCopy copy) =>
    copy.text('Không tìm thấy phiên sạc.', 'Charging session unavailable.');
