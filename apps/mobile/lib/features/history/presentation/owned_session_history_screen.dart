import '../../../core/domain/history_month.dart';
import '../../../core/widgets/history_month_selector.dart';
import '../../../core/api/driver_api_values.dart';
import '../../charging/domain/owned_sessions.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/widgets/visible_rows.dart';
import '../../../core/widgets/flow_page.dart';
import '../../auth/application/auth_controller.dart';
import '../../charging/application/charge_session_controller.dart';
import '../../charging/application/charge_start_controller.dart';
import '../../charging/application/owned_sessions_controller.dart';
import '../../charging/domain/charge_session.dart';
import '../../charging/presentation/owned_session_card.dart';
import '../../charging/presentation/charge_statement_card.dart';
import '../../profile/application/profile_controller.dart';

class OwnedSessionHistoryScreen extends ConsumerWidget {
  const OwnedSessionHistoryScreen({super.key, this.siteId, this.vehicleId});
  final String? siteId, vehicleId;
  @override
  Widget build(BuildContext context, WidgetRef ref) => _HistoryBody(
    key: ValueKey((ref.watch(authScopeProvider), siteId, vehicleId)),
    siteId: siteId,
    vehicleId: vehicleId,
  );
}

class _HistoryBody extends ConsumerStatefulWidget {
  const _HistoryBody({super.key, this.siteId, this.vehicleId});
  final String? siteId, vehicleId;
  @override
  ConsumerState<_HistoryBody> createState() => _HistoryBodyState();
}

class _HistoryBodyState extends ConsumerState<_HistoryBody> {
  HistoryMonth? _month;
  String? _siteId, _vehicleId;
  final Map<String, String> _sites = {};
  final Map<String, String> _vehicles = {};
  @override
  Widget build(BuildContext context) {
    final copy = AppCopy(ref.watch(profileControllerProvider).profile.language);
    final scope = ref.watch(authScopeProvider);
    for (final vehicle
        in ref.watch(profileControllerProvider).profile.vehicles) {
      _vehicles[vehicle.id] = vehicle.label;
    }
    ref.watch(chargeStopProvider);
    ref.watch(chargeStartProvider);
    final filter = OwnedSessionFilter(
      month: _month,
      siteId: widget.siteId ?? _siteId,
      vehicleId: widget.vehicleId ?? _vehicleId,
    );
    final validScope =
        (filter.siteId == null || isDriverApiId(filter.siteId)) &&
        (filter.vehicleId == null || isDriverApiId(filter.vehicleId));
    if (!validScope) {
      return FlowPage(
        title: copy.text('Lịch sử sạc', 'Charging history'),
        children: [
          Text(copy.text('Bộ lọc không hợp lệ.', 'Invalid history filter.')),
        ],
      );
    }
    final controller = ref.watch(
      filteredSessionHistoryControllerProvider(filter),
    );
    return VisibleRows(
      controller: controller,
      builder: (context, sessions) {
        for (final item in sessions.items) {
          if (item.siteId != null && item.siteName != null) {
            _sites[item.siteId!] = item.siteName!;
          }
        }
        return FlowPage(
          title: copy.text('Lịch sử sạc', 'Charging history'),
          showBack: context.canPop(),
          showHeading: context.canPop(),
          backLocation: '/profile',
          backTooltip: copy.back,
          children: [
            Text(
              copy.text('Các phiên sạc của bạn', 'Your charging sessions'),
              style: Theme.of(context).textTheme.headlineSmall,
            ),
            const SizedBox(height: 16),
            ExpansionTile(
              title: Text(copy.text('Bộ lọc', 'Filters')),
              children: [
                HistoryMonthSelector(
                  value: _month,
                  copy: copy,
                  onChanged: (value) => setState(() => _month = value),
                ),
                const SizedBox(height: 12),
                if (widget.vehicleId == null)
                  DropdownButtonFormField<String>(
                    key: ValueKey(('vehicle', _vehicleId)),
                    initialValue: _vehicleId ?? '',
                    isExpanded: true,
                    decoration: InputDecoration(
                      labelText: copy.text('Xe', 'Vehicle'),
                    ),
                    items: [
                      DropdownMenuItem(
                        value: '',
                        child: Text(copy.text('Tất cả xe', 'All vehicles')),
                      ),
                      for (final vehicle in _vehicles.entries)
                        DropdownMenuItem(
                          value: vehicle.key,
                          child: Text(vehicle.value),
                        ),
                    ],
                    onChanged: (value) =>
                        setState(() => _vehicleId = value == '' ? null : value),
                  ),
                if (widget.siteId == null)
                  DropdownButtonFormField<String>(
                    key: ValueKey(('site', _siteId)),
                    initialValue: _siteId ?? '',
                    isExpanded: true,
                    decoration: InputDecoration(
                      labelText: copy.text('Trạm', 'Site'),
                      helperText: copy.text(
                        'Các trạm trong lịch sử đã tải',
                        'Sites from loaded history',
                      ),
                    ),
                    items: [
                      DropdownMenuItem(
                        value: '',
                        child: Text(copy.text('Tất cả trạm', 'All sites')),
                      ),
                      for (final site in _sites.entries)
                        DropdownMenuItem(
                          value: site.key,
                          child: Text(site.value),
                        ),
                    ],
                    onChanged: (value) =>
                        setState(() => _siteId = value == '' ? null : value),
                  ),
                TextButton(
                  onPressed: () => setState(() {
                    _month = null;
                    _siteId = null;
                    _vehicleId = null;
                  }),
                  child: Text(copy.text('Xóa bộ lọc', 'Clear filters')),
                ),
              ],
            ),
            const SizedBox(height: 16),
            if (sessions.loaded && sessions.items.isEmpty)
              InfoCard(
                children: [
                  Text(
                    copy.text(
                      'Chưa có phiên sạc.',
                      'No charging sessions yet.',
                    ),
                  ),
                ],
              ),
            for (final (index, item) in sessions.items.indexed) ...[
              if (beginsHistoryMonth(
                sessions.items,
                index,
                (item) => item.startedAt,
              ))
                HistoryMonthHeading(at: item.startedAt, copy: copy),
              OwnedSessionCard(
                item: item,
                compact: true,
                exactTime: widget.siteId != null || widget.vehicleId != null,
                copy: copy,
                onProgress:
                    !ref
                        .read(selectedChargeSessionProvider.notifier)
                        .canSelectAnotherSession((scope: scope, id: item.id))
                    ? null
                    : () {
                        if (ref
                            .read(selectedChargeSessionProvider.notifier)
                            .select(
                              item,
                              target: (scope: scope, id: item.id),
                            )) {
                          context.go('/charge-session');
                        } else {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              content: Text(
                                copy.text(
                                  'Hoàn tất yêu cầu sạc hiện tại trước khi đổi phiên.',
                                  'Resolve the current charging request before switching sessions.',
                                ),
                              ),
                            ),
                          );
                        }
                      },
                onStatement: () =>
                    _openStatement((scope: scope, id: item.id), copy),
              ),
            ],
            if (sessions.loading)
              LinearProgressIndicator(
                semanticsLabel: copy.text(
                  'Đang tải phiên sạc',
                  'Loading charging sessions',
                ),
              ),
            if (sessions.failed) ...[
              FailureNotice(
                copy.text(
                  'Chưa tải được lịch sử sạc.',
                  'Charging history unavailable.',
                ),
              ),
              OutlinedButton(
                key: const Key('retry-session-history'),
                onPressed: sessions.retry,
                child: Text(copy.text('Thử lại', 'Retry')),
              ),
              const SizedBox(height: 12),
            ],
            if (sessions.hasNext) ...[
              OutlinedButton(
                key: const Key('load-more-sessions'),
                onPressed: sessions.loading || sessions.failed
                    ? null
                    : sessions.loadMore,
                child: Text(copy.text('Tải thêm', 'Load more')),
              ),
              const SizedBox(height: 12),
            ],
            OutlinedButton(
              key: const Key('refresh-session-history'),
              onPressed: sessions.refresh,
              child: Text(copy.text('Tải lại lịch sử', 'Refresh history')),
            ),
          ],
        );
      },
    );
  }

  void _openStatement(ChargeSessionTarget target, AppCopy copy) {
    if (ref.read(authScopeProvider) != target.scope) return;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (context) => Consumer(
        builder: (context, ref, _) {
          if (ref.watch(authScopeProvider) != target.scope) {
            return const SizedBox.shrink();
          }
          final provider = postedChargeStatementProvider(target);
          final statement = ref.watch(provider);
          final error = statement.error;
          return SafeArea(
            top: false,
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
              child: ChargeStatementCard(
                copy: copy,
                sessionId: target.id,
                onClose: () => Navigator.of(context).pop(),
                statement: statement.isLoading ? null : statement.asData?.value,
                issue: statement.isLoading
                    ? null
                    : error is ChargeSessionException
                    ? error.issue
                    : statement.hasError
                    ? ChargeSessionIssue.retry
                    : null,
                retry: () => ref.invalidate(provider),
              ),
            ),
          );
        },
      ),
    );
  }
}
