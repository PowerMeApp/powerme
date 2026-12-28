import '../domain/station.dart';
import '../../../core/widgets/charging_estimate_readout.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/l10n/app_copy.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/flow_page.dart';
import '../../profile/application/profile_controller.dart';
import '../application/station_discovery_controller.dart';
import '../domain/station_discovery.dart';
import 'api_discovery_components.dart';
import 'discovery_origin_panel.dart';
import 'inline_station_road.dart';
import 'station_copy.dart';

class ApiSuggestionsScreen extends ConsumerWidget {
  const ApiSuggestionsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final vehicle = ref.watch(discoveryVehicleProvider);
    final copy = ref.watch(discoveryCopyProvider);
    if (vehicle.isNotEmpty) return _Suggestions(key: ValueKey(vehicle));
    return DiscoveryPage(
      title: copy.text('Gợi ý trạm', 'Station suggestions'),
      copy: copy,
      backLocation: null,
      children: const [DiscoveryVehicleRequired()],
    );
  }
}

class _Suggestions extends ConsumerStatefulWidget {
  const _Suggestions({super.key});

  @override
  ConsumerState<_Suggestions> createState() => _SuggestionsState();
}

class _SuggestionsState extends ConsumerState<_Suggestions> {
  final _soc = TextEditingController();
  final _target = TextEditingController();
  final _editFocus = FocusNode();
  SmartSearchInput? _submitted;
  DiscoverySearch? _lastResultInput;
  StationSearchPage? _lastResultPage;
  DiscoveryOrigin? _consentedOrigin;
  bool _invalid = false;
  final _resultsAnchor = GlobalKey();
  bool _scrollPending = false;
  int _scrollGeneration = 0;

  void _cancelResultScroll() {
    _scrollPending = false;
    _scrollGeneration++;
  }

  void _retry(DiscoverySearch input) {
    _scrollPending = true;
    _scrollGeneration++;
    retryDiscoveryRoutes(ref, input);
  }

  void _revealResults() {
    if (!_scrollPending) return;
    _scrollPending = false;
    final generation = _scrollGeneration;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || generation != _scrollGeneration) return;
      final anchor = _resultsAnchor.currentContext;
      if (anchor == null || !anchor.mounted) return;
      Scrollable.ensureVisible(
        anchor,
        duration: MediaQuery.disableAnimationsOf(context)
            ? Duration.zero
            : const Duration(milliseconds: 250),
        alignment: 0,
      );
    });
  }

  @override
  void dispose() {
    _soc.dispose();
    _target.dispose();
    _editFocus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = ref.watch(discoveryCopyProvider);
    final vehicle = ref
        .watch(profileControllerProvider)
        .profile
        .selectedVehicle;
    final discovery = ref.watch(discoveryContextProvider);
    ref.listen(discoveryContextProvider, (previous, next) {
      if (previous?.origin != next.origin) {
        _cancelResultScroll();
        _consentedOrigin = null;
        _submitted = null;
      }
    });
    final batteryLabel = copy.text(
      'Pin hiện tại (%) · Không bắt buộc',
      'Current battery (%) · Optional',
    );
    final rawSoc = _soc.text.trim().replaceAll(',', '.');
    final soc = double.tryParse(rawSoc);
    final rawTarget = _target.text.trim().replaceAll(',', '.');
    final draft = (soc: soc, targetSoc: double.tryParse(rawTarget));
    final valid =
        (rawSoc.isEmpty || soc != null) &&
        (rawTarget.isEmpty || draft.targetSoc != null) &&
        validSmartSearch(draft) &&
        (draft.targetSoc == null || draft.targetSoc! <= 80);
    final submitted = _submitted;
    final DiscoverySearch input = (
      session: ref.watch(discoverySessionProvider),
      query: (
        text: '',
        page: 1,
        availability: SearchAvailability.all,
        sort: StationSearchSort.all,
        chargingSpeed: null,
      ),
      origin: discovery.origin,
      smart: submitted,
      consentToRoute:
          submitted != null &&
          discovery.origin != null &&
          identical(_consentedOrigin, discovery.origin),
    );
    final results = submitted == null || discovery.origin == null
        ? null
        : ref.watch(discoverySearchProvider(input));
    if (_lastResultInput != input) {
      _lastResultInput = input;
      _lastResultPage = null;
    }
    final response = results?.value;
    final updateUnavailable =
        response?.nearestUnavailable ==
            NearestUnavailable.providerUnavailable &&
        _lastResultPage != null;
    if (response != null &&
        !results!.isLoading &&
        !results.hasError &&
        !updateUnavailable &&
        response.items.isNotEmpty) {
      _lastResultPage = response;
    }
    if (results != null) {
      if (!results.isLoading) _revealResults();
      ref.listen(discoverySearchProvider(input), (_, next) {
        if (!next.isLoading) _revealResults();
      });
    }
    return DiscoveryPage(
      title: copy.text('Gợi ý trạm', 'Station suggestions'),
      copy: copy,
      backLocation: null,
      branded: true,
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DiscoveryHeading(
              copy.text('Gợi ý trạm phù hợp', 'Compatible station suggestions'),
              Icons.auto_awesome_outlined,
            ),
            const SizedBox(height: 12),
            if (vehicle != null) ...[
              HeroCard(
                accent: PowerMeColors.gold,
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Icon(
                          Icons.directions_car_filled_outlined,
                          color: PowerMeColors.gold,
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Text(
                            vehicle.label,
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 12,
                      runSpacing: 6,
                      children: [
                        if (vehicle.batteryCapacityKwh case final capacity?)
                          Text(
                            copy.text(
                              'Pin ${localeNumber(capacity, copy)} kWh',
                              '${localeNumber(capacity, copy)} kWh battery',
                            ),
                          ),
                        if (vehicle.connectors.isNotEmpty)
                          Text(vehicle.connectors.join(' · ')),
                      ],
                    ),
                    TextButton(
                      onPressed: () => context.go('/profile'),
                      child: Text(copy.text('Quản lý xe', 'Manage vehicles')),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
            ],
            const DiscoveryOriginSelector(),
            const SizedBox(height: 16),
            if (discovery.origin == null)
              Text(
                copy.text(
                  'Chưa chọn điểm đi. Chọn điểm đi trước khi xem gợi ý.',
                  'No starting point selected. Choose one before viewing suggestions.',
                ),
              ),
            InfoCard(
              spacing: 8,
              children: [
                Text(
                  batteryLabel,
                  style: Theme.of(context).textTheme.labelLarge,
                ),
                Semantics(
                  label: batteryLabel,
                  child: TextField(
                    key: const Key('suggestion-soc'),
                    focusNode: _editFocus,
                    controller: _soc,
                    inputFormatters: [_batteryInputFormatter(100)],
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    onChanged: (_) => setState(() {
                      _cancelResultScroll();
                      _invalid = false;
                      _submitted = null;
                    }),
                  ),
                ),
                ExpansionTile(
                  key: const Key('charging-need-details'),
                  expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
                  tilePadding: EdgeInsets.zero,
                  childrenPadding: const EdgeInsets.only(top: 24),
                  title: Text(
                    copy.text(
                      'Nhu cầu sạc · Không bắt buộc',
                      'Charging need · Optional',
                    ),
                  ),
                  children: [
                    TextField(
                      key: const Key('suggestion-target'),
                      controller: _target,
                      inputFormatters: [_batteryInputFormatter(80)],
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      decoration: InputDecoration(
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 16,
                        ),
                        labelText: copy.text(
                          'Muốn sạc tới (≤80%)',
                          'Target battery (≤80%)',
                        ),
                      ),
                      onChanged: (_) => setState(() {
                        _cancelResultScroll();
                        _invalid = false;
                        _submitted = null;
                      }),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      copy.text(
                        'Tối đa 80%, cao hơn pin hiện tại. Có thể để trống.',
                        'At most 80%, above current battery. Can be left blank.',
                      ),
                    ),
                  ],
                ),
                if (_invalid)
                  FailureNotice(
                    copy.text(
                      'Nhập pin hiện tại từ 0% đến 100%. Mức muốn sạc tới cần pin hiện tại, phải cao hơn pin hiện tại và không quá 80%. Nếu pin hiện tại từ 80%, để trống mức muốn sạc tới.',
                      'Enter current battery from 0% to 100%. Target needs current battery, must be higher than it and at most 80%. If current battery is 80% or more, leave the target blank.',
                    ),
                  ),
                if (valid)
                  Text(
                    roadDisclosure(copy),
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                FilledButton.icon(
                  key: const Key('submit-smart-search'),
                  onPressed: () async {
                    FocusScope.of(context).unfocus();
                    var acceptedOrigin = discovery.origin;
                    if (valid && acceptedOrigin == null) {
                      final session = input.session;
                      final socText = _soc.text;
                      final targetText = _target.text;
                      await showDiscoveryOriginPicker(context);
                      if (!mounted ||
                          session != ref.read(discoverySessionProvider) ||
                          socText != _soc.text ||
                          targetText != _target.text) {
                        return;
                      }
                      final current = ref.read(discoveryContextProvider);
                      acceptedOrigin = current.origin;
                      if (acceptedOrigin == null) return;
                    }
                    final shareOrigin = valid && acceptedOrigin != null;
                    if (valid) {
                      _scrollPending = true;
                      _scrollGeneration++;
                    }
                    if (valid &&
                        input.smart == draft &&
                        input.consentToRoute == shareOrigin) {
                      ref.invalidate(discoverySearchProvider(input));
                    }
                    setState(() {
                      _invalid = !valid;
                      _submitted = valid ? draft : null;
                      _consentedOrigin = shareOrigin ? acceptedOrigin : null;
                    });
                  },
                  icon: const Icon(Icons.bolt_outlined),
                  label: Text(copy.text('Xem gợi ý', 'See suggestions')),
                ),
              ],
            ),
            const SizedBox(height: 12),
            SizedBox(key: _resultsAnchor),
            if (results != null)
              ...results.when(
                skipLoadingOnRefresh: true,
                skipLoadingOnReload: false,
                skipError: true,
                loading: () => <Widget>[
                  Semantics(
                    liveRegion: true,
                    child: Text(
                      copy.text(
                        'Đang tìm trạm phù hợp…',
                        'Finding compatible stations…',
                      ),
                    ),
                  ),
                  const LinearProgressIndicator(),
                ],
                error: (error, _) => <Widget>[
                  DiscoveryRetry(
                    message: roadError(
                      error,
                      copy,
                      fallback: copy.text(
                        'Không tải được gợi ý.',
                        'Could not load suggestions.',
                      ),
                      invalid: copy.text(
                        'Hãy kiểm tra điểm đi, mức pin và bộ lọc.',
                        'Check the starting point, battery level and filters.',
                      ),
                    ),
                    copy: copy,
                    retry: canRetryDiscovery(error)
                        ? () => _retry(input)
                        : null,
                    edit: invalidDiscoveryInput(error)
                        ? _editFocus.requestFocus
                        : null,
                    editLabel: copy.text('Sửa thông tin', 'Edit inputs'),
                  ),
                ],
                data: (received) {
                  final page = updateUnavailable ? _lastResultPage! : received;
                  return [
                    if (page.nearestUnavailable !=
                        NearestUnavailable.providerUnavailable)
                      Semantics(
                        liveRegion: true,
                        header: true,
                        child: Text(
                          copy.text(
                            'Tìm thấy ${page.items.length} trạm phù hợp',
                            'Found ${page.items.length} matching ${page.items.length == 1 ? 'station' : 'stations'}',
                          ),
                          key: const Key('suggestion-result-count'),
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                      ),
                    if (results.isLoading) ...[
                      const LinearProgressIndicator(),
                      Text(
                        copy.text(
                          'Đang cập nhật; đang hiển thị kết quả trước.',
                          'Updating; showing previous results.',
                        ),
                      ),
                    ],
                    if ((results.hasError || updateUnavailable) &&
                        !results.isLoading)
                      Text(
                        copy.text(
                          'Chưa cập nhật được. Đang giữ kết quả trước; hãy thử lại.',
                          'Could not update. Keeping previous results; try again.',
                        ),
                        key: const Key('suggestion-update-error'),
                      ),
                    if (page.routeCoverage?.partial == true ||
                        results.hasError ||
                        updateUnavailable) ...[
                      if (page.routeCoverage?.partial == true)
                        Text(
                          copy.text(
                            'Một số trạm khác chưa có thông tin đường đi.',
                            'Routes for some other stations are not available yet.',
                          ),
                        ),
                      TextButton(
                        key: const Key('update-suggestions'),
                        onPressed: results.isLoading
                            ? null
                            : () => _retry(input),
                        child: Text(
                          copy.text(
                            results.isLoading
                                ? 'Đang cập nhật…'
                                : 'Cập nhật gợi ý',
                            results.isLoading
                                ? 'Updating…'
                                : 'Update suggestions',
                          ),
                        ),
                      ),
                    ],
                    if (page.nearestUnavailable ==
                        NearestUnavailable.providerUnavailable)
                      DiscoveryRetry(
                        message: copy.text(
                          'Chưa lấy được đường đi đến các trạm. Hãy thử lại.',
                          'Could not retrieve station routes. Please retry.',
                        ),
                        copy: copy,
                        retry: () => _retry(input),
                      ),
                    if (page.confirmedRoadNearest)
                      Text(
                        copy.text('Gần theo đường đi', 'Nearby by road'),
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    if (page.rangeKm case final range?)
                      Text(
                        copy.text(
                          'Tầm pin ước tính: ${localeNumber(range, copy, decimals: 1)} km',
                          'Estimated battery range: ${localeNumber(range, copy, decimals: 1)} km',
                        ),
                      ),
                    if (page.confirmedRoadNearest) ...[
                      ExpansionTile(
                        key: const Key('road-selection-details'),
                        tilePadding: EdgeInsets.zero,
                        title: Text(
                          copy.text(
                            'Cách chọn trạm',
                            'How stations are selected',
                          ),
                        ),
                        children: [
                          Text(
                            copy.text(
                              'So sánh đường đi của tối đa 6 trạm phù hợp gần điểm đi. Có thể còn trạm khác ngoài nhóm này.',
                              'Compares routes for up to 6 compatible stations near your starting point. Other stations may lie outside this group.',
                            ),
                          ),
                          Text(
                            copy.text(
                              'Nhập mức pin để so sánh lái và chờ; chọn mức pin muốn sạc tới nếu muốn tính cả sạc.',
                              'Enter battery level to compare driving and waiting; choose a target battery level to include charging.',
                            ),
                          ),
                        ],
                      ),
                    ],
                    if (page.rangeKm == null &&
                        !page.confirmedRoadNearest &&
                        page.nearestUnavailable !=
                            NearestUnavailable.providerUnavailable)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Text(
                          page.selectionMode == StationSelectionMode.roadNearest
                              ? _nearestUnavailable(
                                  page.nearestUnavailable,
                                  copy,
                                )
                              : submitted?.soc != null
                              ? _fallback(page.smartUnavailable, copy)
                              : copy.text(
                                  'Chưa xác nhận thứ tự theo đường bộ. Đây là danh sách trạm phù hợp.',
                                  'Road order is unconfirmed. This is a list of compatible stations.',
                                ),
                        ),
                      ),
                    if (page.rangeKm == null &&
                        submitted?.soc == null &&
                        !page.confirmedRoadNearest &&
                        page.nearestUnavailable !=
                            NearestUnavailable.noCandidates &&
                        page.nearestUnavailable !=
                            NearestUnavailable.providerUnavailable)
                      OutlinedButton(
                        key: const Key('retry-road-nearest'),
                        onPressed: () => _retry(input),
                        child: Text(
                          copy.text(
                            'Thử lại tìm theo đường bộ',
                            'Retry road selection',
                          ),
                        ),
                      ),
                    if (page.items.isEmpty &&
                        page.nearestUnavailable !=
                            NearestUnavailable.providerUnavailable &&
                        page.selectionMode != StationSelectionMode.roadNearest)
                      Text(
                        copy.text(
                          page.routeCoverage != null &&
                                  page.routeCoverage!.succeeded > 0
                              ? 'Không có trạm trong nhóm tuyến đã lấy được phù hợp với mức pin hiện tại.'
                              : 'Không tìm thấy trạm tương thích.',
                          page.routeCoverage != null &&
                                  page.routeCoverage!.succeeded > 0
                              ? 'No stations among the retrieved routes are reachable with this battery level.'
                              : 'No compatible stations found.',
                        ),
                      ),
                    for (final (index, hit) in page.items.indexed)
                      _SuggestionResult(
                        key: ValueKey(hit.station.id),
                        hit: hit,
                        copy: copy,
                        rank: page.rangeKm != null || page.confirmedRoadNearest
                            ? index + 1
                            : null,
                        roadNearest: page.confirmedRoadNearest,
                        showRoadEstimate:
                            input.consentToRoute &&
                            page.rankingSource ==
                                StationRankingSource.vietmapRoute &&
                            (page.rangeKm != null || page.confirmedRoadNearest),
                        onTap: () => openStation(
                          context,
                          ref,
                          hit.station,
                          fromSuggestions: true,
                        ),
                      ),
                  ];
                },
              ),
          ],
        ),
      ],
    );
  }
}

class _SuggestionResult extends StatelessWidget {
  const _SuggestionResult({
    super.key,
    required this.hit,
    required this.copy,
    required this.rank,
    required this.onTap,
    required this.showRoadEstimate,
    required this.roadNearest,
  });

  final StationSearchHit hit;
  final AppCopy copy;
  final int? rank;
  final VoidCallback onTap;
  final bool showRoadEstimate;
  final bool roadNearest;

  @override
  Widget build(BuildContext context) {
    final station = hit.station;
    final connector = hit.bestConnector;
    final top =
        rank == 1 &&
        (roadNearest ||
            hit.reach == ArrivalReach.ok ||
            hit.reach == ArrivalReach.tight);
    final actionKey = ValueKey('suggestion-result-${station.id}');
    final actionLabel = Text(copy.text('Xem trạm', 'View station'));
    final metrics = [
      MetricItem(
        copy.text('Sạc ước tính', 'Estimated charging'),
        estimatedMinutes(hit.chargeMinutes, copy),
        Icons.bolt_outlined,
      ),
      MetricItem(
        copy.text('Chi phí tối đa ước tính', 'Estimated upper cost'),
        hit.maxCostVnd == null
            ? _unknown(copy)
            : vnd(hit.maxCostVnd, copy: copy),
        Icons.payments_outlined,
      ),
    ];
    final children = <Widget>[
      if (top)
        StatusBadge(
          roadNearest
              ? copy.text('Gần theo đường bộ', 'Nearby by road')
              : copy.text('Gợi ý hàng đầu', 'Top suggestion'),
          color: PowerMeColors.gold,
        ),
      DiscoveryStationTitle(
        station: station,
        copy: copy,
        title: rank == null || top ? null : '$rank. ${station.name}',
      ),
      Align(
        alignment: Alignment.centerLeft,
        child: AvailablePortsBadge(station, copy),
      ),
      InlineStationRoad(
        station: station,
        copy: copy,
        estimate: showRoadEstimate ? hit.roadEstimate : null,
      ),
      if (!roadNearest) ...[
        StatusBadge(switch (hit.reach) {
          ArrivalReach.ok => copy.text('Đủ dự phòng', 'Reserve OK'),
          ArrivalReach.tight => copy.text('Sát ngưỡng', 'Tight reserve'),
          ArrivalReach.risky => copy.text('Rủi ro', 'Risky'),
          ArrivalReach.unknown => copy.text(
            'Chưa rõ dự phòng',
            'Reserve unknown',
          ),
        }),
        MetricGrid(
          items: [
            MetricItem(
              copy.text('Pin khi đến', 'Arrival battery'),
              arrivalBatteryLabel(hit.arrivalSoc, copy),
              Icons.battery_charging_full_outlined,
            ),
            MetricItem(
              hit.targetSoc == null
                  ? copy.text('Lái + chờ', 'Drive + wait')
                  : copy.text(
                      'Tổng thời gian ước tính',
                      'Estimated total time',
                    ),
              estimatedMinutes(hit.totalMinutes, copy),
              Icons.schedule_outlined,
            ),
          ],
        ),
        if (hit.targetSoc case final target?)
          Text(
            '${copy.text("Muốn sạc tới", "Target battery")}: ${localeNumber(target, copy)}%',
          ),
        ExpansionTile(
          tilePadding: EdgeInsets.zero,
          title: Text(copy.text('Chi tiết ước tính', 'Estimate details')),
          expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
          childrenPadding: const EdgeInsets.symmetric(vertical: 8),
          children: [
            Text(
              copy.text(
                'Ước tính theo mẫu xe; thực tế có thể khác.',
                'Estimated for your vehicle model; actual results may vary.',
              ),
            ),
            const SizedBox(height: 8),
            if (hit.chargeReason == 'taper_model_unavailable')
              Text(
                copy.text(
                  'Chưa ước tính được thời gian sạc gần đầy.',
                  'Near-full charging duration is unknown.',
                ),
              ),

            if (connector != null) ...[
              Text(
                '${connectorLabel(connector, copy)} · ${connectorStatus(connector, copy)}',
              ),
              if (availabilityUnconfirmed(connector))
                Text(
                  unconfirmedAvailabilityLabel(connector.availableNow, copy),
                ),
            ] else
              Text(
                copy.text(
                  'Chưa xác định được cổng phù hợp để ước tính.',
                  'No connector could be selected for the estimate.',
                ),
              ),
            const SizedBox(height: 8),
            ArrivalWaitReadout(
              estimate: hit.waitAtArrival,
              copy: copy,
              legacyMinutes: hit.waitMinutes,
            ),
            if (connector != null &&
                connector.status != StationStatus.available)
              TimeLeftReadout(
                estimate: hit.timeLeft ?? connector.timeLeft,
                copy: copy,
                usable:
                    connector.quality == DataQuality.observed &&
                    connector.status == StationStatus.inUse,
              ),
            if (hit.targetSoc != null) ...[
              const SizedBox(height: 8),
              MetricGrid(items: metrics),
            ],
          ],
        ),
      ],
      if (top)
        FilledButton(key: actionKey, onPressed: onTap, child: actionLabel)
      else
        OutlinedButton(key: actionKey, onPressed: onTap, child: actionLabel),
    ];
    if (!top) return InfoCard(children: children);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: HeroCard(
        key: const Key('top-station-suggestion'),
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final child in children)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 5),
                child: child,
              ),
          ],
        ),
      ),
    );
  }
}

String _unknown(AppCopy copy) => copy.text('Chưa xác định', 'Unknown');

String _fallback(SmartUnavailable? reason, AppCopy copy) {
  return switch (reason) {
    SmartUnavailable.noSoc => copy.text(
      'Chưa nhập mức pin.',
      'Current battery is missing.',
    ),
    SmartUnavailable.noLocation => copy.text(
      'Chưa chọn điểm đi.',
      'No starting point selected.',
    ),
    SmartUnavailable.missingVehicleSpecs => copy.text(
      'Thiếu thông số pin hoặc tầm hoạt động của xe.',
      'Vehicle battery or range specifications are missing.',
    ),
    null => copy.text(
      'Chưa có ước tính thông minh.',
      'Smart estimates are unavailable.',
    ),
  };
}

String _nearestUnavailable(NearestUnavailable? reason, AppCopy copy) =>
    switch (reason) {
      NearestUnavailable.noLocation => copy.text(
        'Chọn điểm đi để tìm trạm theo đường bộ.',
        'Choose a starting point for road-based station selection.',
      ),
      NearestUnavailable.consentRequired => copy.text(
        'Xác nhận chia sẻ điểm đi để tìm trạm theo đường bộ.',
        'Confirm sharing your starting point for road-based selection.',
      ),
      NearestUnavailable.noCandidates => copy.text(
        'Chưa có trạm phù hợp với dữ liệu mới trong khu vực tìm kiếm.',
        'No compatible stations with fresh data in the searched area.',
      ),
      _ => copy.text(
        'Chưa xác nhận được trạm gần nhất theo đường bộ. Hãy thử lại.',
        'Could not confirm the nearest stations by road. Please retry.',
      ),
    };

TextInputFormatter _batteryInputFormatter(double maximum) =>
    TextInputFormatter.withFunction((oldValue, newValue) {
      final text = newValue.text;
      if (!RegExp(r'^[0-9]*([.,][0-9]*)?$').hasMatch(text)) return oldValue;
      // Keep empty edits and a decimal separator usable while typing.
      if (text.isEmpty || text == '.' || text == ',') return newValue;
      final value = double.tryParse(text.replaceAll(',', '.'));
      return value != null && value.isFinite && value >= 0 && value <= maximum
          ? newValue
          : oldValue;
    });
