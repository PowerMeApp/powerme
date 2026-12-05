import '../../../core/widgets/history_filter_page.dart';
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
  bool _filterOpen = false;
  HistoryMonth? _draftMonth;
  String? _draftSite, _draftVehicle;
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
        if (_filterOpen) {
          return HistoryFilterPage(
            copy: copy,
            onBack: () => setState(() => _filterOpen = false),
            onReset: () => setState(() {
              _draftMonth = null;
              _draftSite = null;
              _draftVehicle = null;
            }),
            onApply: () {
              if (!mounted || ref.read(authScopeProvider) != scope) return;
              setState(() {
                _month = _draftMonth;
                _siteId = _draftSite;
                _vehicleId = _draftVehicle;
                _filterOpen = false;
              });
            },
            children: [
              if (widget.siteId != null)
                Text(
                  copy.text(
                    'Trạm cố định: ${_sites[widget.siteId] ?? "Trạm đã chọn"}',
                    'Fixed site: ${_sites[widget.siteId] ?? "Selected site"}',
                  ),
                ),
              if (widget.vehicleId != null)
                Text(
                  copy.text(
                    'Xe cố định: ${_vehicles[widget.vehicleId] ?? "Xe đã chọn"}',
                    'Fixed vehicle: ${_vehicles[widget.vehicleId] ?? "Selected vehicle"}',
                  ),
                ),
              Text(
                copy.text('Thời gian', 'Time'),
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 12),
              HistoryMonthSelector(
                value: _draftMonth,
                copy: copy,
                onChanged: (value) => setState(() => _draftMonth = value),
              ),
              const SizedBox(height: 12),
              if (widget.vehicleId == null)
                DropdownButtonFormField<String>(
                  key: ValueKey(('vehicle', _draftVehicle)),
                  initialValue: _draftVehicle ?? '',
                  isExpanded: true,
                  isDense: false,
                  itemHeight: null,
                  decoration: InputDecoration(
                    labelText: copy.text('Xe', 'Vehicle'),
                  ),
                  items: [
                    DropdownMenuItem(
                      value: '',
                      child: Text(copy.text('Tất cả xe', 'All vehicles')),
                    ),
                    for (final vehicle in {
                      ..._vehicles,
                      if (_draftVehicle != null &&
                          !_vehicles.containsKey(_draftVehicle))
                        _draftVehicle!: _draftVehicle!,
                    }.entries)
                      DropdownMenuItem(
                        value: vehicle.key,
                        child: Text(vehicle.value),
                      ),
                  ],
                  onChanged: (value) => setState(
                    () => _draftVehicle = value == '' ? null : value,
                  ),
                ),
              const SizedBox(height: 12),
              if (widget.siteId == null)
                DropdownButtonFormField<String>(
                  key: ValueKey(('site', _draftSite)),
                  initialValue: _draftSite ?? '',
                  isExpanded: true,
                  isDense: false,
                  itemHeight: null,
                  decoration: InputDecoration(
                    labelText: copy.text('Trạm', 'Site'),
                    helperMaxLines: 4,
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
                    for (final site in {
                      ..._sites,
                      if (_draftSite != null && !_sites.containsKey(_draftSite))
                        _draftSite!: _draftSite!,
                    }.entries)
                      DropdownMenuItem(
                        value: site.key,
                        child: Text(site.value),
                      ),
                  ],
                  onChanged: (value) =>
                      setState(() => _draftSite = value == '' ? null : value),
                ),
            ],
          );
        }
        return FlowPage(
          key: PageStorageKey(('session-history', scope, filter)),
          title: copy.text('Lịch sử sạc', 'Charging history'),
          showBack: context.canPop(),
          showHeading: context.canPop(),
          backLocation: '/profile',
          backTooltip: copy.back,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    copy.text(
                      'Các phiên sạc của bạn',
                      'Your charging sessions',
                    ),
                    style: Theme.of(context).textTheme.headlineSmall,
                  ),
                ),
                IconButton(
                  key: const Key('open-history-filters'),
                  tooltip: copy.text('Bộ lọc', 'Filters'),
                  onPressed: () => setState(() {
                    _draftMonth = _month;
                    _draftSite = _siteId;
                    _draftVehicle = _vehicleId;
                    _filterOpen = true;
                  }),
                  icon: const Icon(Icons.tune),
                ),
              ],
            ),
            Text(
              [
                _month == null
                    ? copy.text('Tất cả tháng', 'All months')
                    : '${_month!.month}/${_month!.year}',
                if (filter.siteId != null)
                  _sites[filter.siteId] ??
                      copy.text('Trạm đã chọn', 'Selected site'),
                if (filter.vehicleId != null)
                  _vehicles[filter.vehicleId] ??
                      copy.text('Xe đã chọn', 'Selected vehicle'),
              ].join(' · '),
              key: const Key('session-filter-summary'),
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
                          context.push('/history/session');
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
