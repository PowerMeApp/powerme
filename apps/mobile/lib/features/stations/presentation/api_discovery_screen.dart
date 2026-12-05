import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../app/composition/vietmap_config.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/format.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/brand_mark.dart';
import '../../reservations/presentation/reservation_screens.dart';
import '../application/station_discovery_controller.dart';
import '../application/map_location_controller.dart';
import '../domain/station_discovery.dart';
import 'api_discovery_components.dart';
import 'discovery_origin_panel.dart';
import 'inline_station_road.dart';
import 'road_format.dart';
import 'vietmap_surface.dart';

class ApiDiscoveryScreen extends ConsumerWidget {
  const ApiDiscoveryScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final vehicle = ref.watch(discoveryVehicleProvider);
    final copy = ref.watch(discoveryCopyProvider);
    if (vehicle.isNotEmpty) return _StationSearch(key: ValueKey(vehicle));
    return DiscoveryPage(
      title: copy.home,
      copy: copy,
      backLocation: null,
      children: const [DiscoveryVehicleRequired()],
    );
  }
}

class _StationSearch extends ConsumerStatefulWidget {
  const _StationSearch({super.key});
  @override
  ConsumerState<_StationSearch> createState() => _StationSearchState();
}

class _StationSearchState extends ConsumerState<_StationSearch> {
  final _text = TextEditingController();
  final _editFocus = FocusNode();
  String _query = '';
  int _page = 1;
  SearchAvailability _availability = SearchAvailability.all;
  StationSearchSort _sort = StationSearchSort.all;
  ChargingSpeed? _speed;
  DiscoveryOrigin? _roadConsentOrigin;
  bool _showMap = true;
  String? _selected;
  @override
  void dispose() {
    _text.dispose();
    _editFocus.dispose();
    super.dispose();
  }

  void _change(VoidCallback action) {
    ref.read(selectedDiscoveryStationProvider.notifier).clear();
    setState(() {
      action();
      _page = 1;
      _selected = null;
    });
  }

  Future<void> _search(AppCopy copy) async {
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        scrollable: true,
        title: Text(copy.text('Tìm trạm sạc', 'Find stations')),
        content: TextField(
          key: const Key('station-search-query'),
          controller: _text,
          maxLength: 120,
          textInputAction: TextInputAction.search,
          decoration: InputDecoration(
            labelText: copy.text('Tên trạm hoặc địa chỉ', 'Station or address'),
          ),
          onSubmitted: (_) => Navigator.pop(context),
        ),
        actions: [
          TextButton(
            key: const Key('clear-station-search'),
            onPressed: _text.clear,
            child: Text(copy.text('Xóa', 'Clear')),
          ),
          FilledButton(
            key: const Key('submit-station-search'),
            onPressed: () => Navigator.pop(context),
            child: Text(copy.text('Tìm trạm', 'Find stations')),
          ),
        ],
      ),
    );
    if (mounted) _change(() => _query = _text.text.trim());
  }

  Future<void> _filters(AppCopy copy) => showModalBottomSheet<void>(
    context: context,
    useSafeArea: true,
    isScrollControlled: true,
    builder: (context) => SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const DiscoveryOriginSelector(),
          const SizedBox(height: 16),
          Wrap(
            spacing: 8,
            children: [
              for (final option in SearchAvailability.values)
                ChoiceChip(
                  key: ValueKey('station-availability-${option.apiValue}'),
                  label: Text(_availabilityText(option, copy)),
                  selected: option == _availability,
                  onSelected: (_) {
                    _change(() => _availability = option);
                    Navigator.pop(context);
                  },
                ),
            ],
          ),
          const SizedBox(height: 16),
          OutlinedButton.icon(
            key: const Key('open-suggestions'),
            onPressed: () {
              Navigator.pop(context);
              this.context.push('/suggestions');
            },
            icon: const Icon(Icons.auto_awesome_outlined),
            label: Text(copy.text('Gợi ý trạm', 'Suggestions')),
          ),
        ],
      ),
    ),
  );
  Widget _chips(AppCopy copy) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    child: Row(
      children: [
        _chip(
          'station-filter-all',
          copy.text('Tất cả', 'All'),
          _sort == StationSearchSort.all &&
              _speed == null &&
              _availability == SearchAvailability.all,
          () => _change(() {
            _sort = StationSearchSort.all;
            _speed = null;
            _availability = SearchAvailability.all;
          }),
        ),
        _chip(
          'station-sort-nearest',
          copy.text('Gần nhất', 'Nearest'),
          _sort == StationSearchSort.nearest,
          () async {
            if (ref.read(discoveryContextProvider).origin == null) {
              await showDiscoveryOriginPicker(context);
              if (!mounted) return;
            }
            if (ref.read(discoveryContextProvider).origin == null) return;
            final origin = ref.read(discoveryContextProvider).origin!;
            if (identical(_roadConsentOrigin, origin)) {
              _change(() => _sort = StationSearchSort.nearest);
              return;
            }
            final accepted = await showDialog<bool>(
              context: context,
              builder: (context) => AlertDialog(
                scrollable: true,
                title: Text(
                  copy.text(
                    'Tìm gần nhất theo đường bộ?',
                    'Find nearest by road?',
                  ),
                ),
                content: Text(roadDisclosure(copy)),
                actions: [
                  TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: Text(copy.text('Đóng', 'Close')),
                  ),
                  FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    child: Text(copy.text('Đồng ý', 'Agree')),
                  ),
                ],
              ),
            );
            if (accepted == true &&
                mounted &&
                identical(origin, ref.read(discoveryContextProvider).origin)) {
              _roadConsentOrigin = origin;
              _change(() => _sort = StationSearchSort.nearest);
            }
          },
        ),
        _chip(
          'station-sort-price',
          copy.text('Giá thấp nhất', 'Lowest price'),
          _sort == StationSearchSort.price,
          () => _change(() => _sort = StationSearchSort.price),
        ),
        _chip(
          'station-filter-ultra',
          copy.text('Siêu nhanh · DC ≥150 kW', 'Ultra-fast · DC ≥150 kW'),
          _speed != null,
          () => _change(
            () => _speed = _speed == null ? ChargingSpeed.ultraFast : null,
          ),
        ),
      ],
    ),
  );
  Widget _chip(String key, String text, bool selected, VoidCallback tap) =>
      Padding(
        padding: const EdgeInsets.only(right: 8),
        child: ChoiceChip(
          key: Key(key),
          label: Text(text),
          selected: selected,
          onSelected: (_) => tap(),
          materialTapTargetSize: MaterialTapTargetSize.padded,
        ),
      );
  @override
  Widget build(BuildContext context) {
    final copy = ref.watch(discoveryCopyProvider);
    final discovery = ref.watch(discoveryContextProvider);
    ref.listen(
      discoveryContextProvider,
      (_, _) => setState(() {
        _page = 1;
        _selected = null;
      }),
    );
    final DiscoverySearch input = (
      session: ref.watch(discoverySessionProvider),
      query: (
        text: _query,
        page: _page,
        availability: _availability,
        sort: _sort,
        chargingSpeed: _speed,
      ),
      origin: discovery.origin,
      smart: null,
      consentToRoute:
          _sort == StationSearchSort.nearest &&
          discovery.origin != null &&
          identical(discovery.origin, _roadConsentOrigin),
    );
    final results = ref.watch(discoverySearchProvider(input));
    final hits = results.isLoading
        ? const <StationSearchHit>[]
        : results.value?.items ?? const <StationSearchHit>[];
    final selected =
        hits.where((x) => x.station.id == _selected).firstOrNull ??
        hits.firstOrNull;
    Widget status() => results.when(
      skipLoadingOnRefresh: false,
      skipLoadingOnReload: false,
      loading: () => const LinearProgressIndicator(),
      error: (e, _) => Card(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                copy.text(
                  'Chưa tải được trạm. Kiểm tra kết nối hoặc đổi bộ lọc.',
                  'Stations unavailable. Check connection or change filters.',
                ),
              ),
              TextButton(
                onPressed: () => ref.invalidate(discoverySearchProvider(input)),
                child: Text(copy.text('Thử lại', 'Retry')),
              ),
            ],
          ),
        ),
      ),
      data: (page) => page.items.isEmpty
          ? Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Text(
                  copy.text('Không có trạm phù hợp.', 'No matching stations.'),
                ),
              ),
            )
          : const SizedBox.shrink(),
    );
    Widget pages() => Wrap(
      spacing: 8,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (_page > 1)
          TextButton(
            onPressed: () => setState(() {
              _page--;
              _selected = null;
            }),
            child: Text(copy.text('Trang trước', 'Previous')),
          ),
        if (results.value?.hasNext == true)
          TextButton(
            key: const Key('next-station-page'),
            onPressed: () => setState(() {
              _page++;
              _selected = null;
            }),
            child: Text(copy.text('Trang sau', 'Next')),
          ),
      ],
    );
    if (!_showMap) {
      return ReservationVisibility(
        child: _listMode(copy, input, results, hits, discovery),
      );
    }
    final config = ref.watch(vietmapConfigProvider);
    return ReservationVisibility(
      child: Scaffold(
        appBar: AppBar(title: const BrandMark(), toolbarHeight: 48),
        body: SafeArea(
          top: false,
          child: LayoutBuilder(
            builder: (context, box) => Stack(
              key: const Key('station-fullscreen-map'),
              children: [
                Positioned.fill(
                  child: config?.configured == true
                      ? VietmapSurface(
                          config: config!,
                          padding: const EdgeInsets.only(bottom: 180),
                          fitResults: true,
                          showDeviceLocation: true,
                          selectedId: selected?.station.id,
                          stations: hits
                              .map((x) => x.station)
                              .toList(growable: false),
                          origin: discovery.origin?.location,
                          onSelect: (id) => setState(() => _selected = id),
                          copy: copy,
                        )
                      : Center(child: statusMapUnavailable(copy)),
                ),
                Positioned(
                  top: 8,
                  right: 20,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      IconButton.filledTonal(
                        key: const Key('map-search'),
                        tooltip: copy.text('Tìm trạm', 'Find stations'),
                        onPressed: () => _search(copy),
                        icon: const Icon(Icons.search),
                      ),
                      const SizedBox(height: 8),
                      IconButton.filledTonal(
                        key: const Key('map-recenter'),
                        tooltip: copy.text('Vị trí của tôi', 'My location'),
                        onPressed: () => ref
                            .read(mapLocationControllerProvider.notifier)
                            .locate(),
                        icon: const Icon(Icons.my_location),
                      ),
                      const SizedBox(height: 8),
                      IconButton.filledTonal(
                        key: const Key('map-options'),
                        tooltip: copy.text(
                          'Điểm đi và bộ lọc',
                          'Origin and filters',
                        ),
                        onPressed: () => _filters(copy),
                        icon: const Icon(Icons.tune),
                      ),
                      const SizedBox(height: 8),
                      OutlinedButton.icon(
                        key: const Key('toggle-station-map'),
                        onPressed: () => setState(() => _showMap = false),
                        icon: const Icon(Icons.view_list_outlined),
                        label: Text(copy.text('Danh sách', 'List')),
                      ),
                    ],
                  ),
                ),
                Positioned(
                  left: 20,
                  right: 20,
                  bottom: 8,
                  child: ConstrainedBox(
                    constraints: BoxConstraints(
                      maxHeight: (box.maxHeight - 270).clamp(
                        80.0,
                        box.maxHeight * .62,
                      ),
                    ),
                    child: SingleChildScrollView(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const ActiveReservationBanner(),
                          _chips(copy),
                          status(),
                          if (selected != null)
                            Card(
                              key: const Key('selected-station-card'),
                              child: InkWell(
                                onTap: () =>
                                    openStation(context, ref, selected.station),
                                child: Padding(
                                  padding: const EdgeInsets.all(16),
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: [
                                      DiscoveryStationTitle(
                                        station: selected.station,
                                        copy: copy,
                                      ),
                                      const SizedBox(height: 8),
                                      AvailablePortsBadge(
                                        selected.station,
                                        copy,
                                      ),
                                      const SizedBox(height: 8),
                                      if (selected.station.tariff?.current !=
                                          null)
                                        Text(
                                          '${vnd(selected.station.tariff!.current!.pricePerKwhVnd, copy: copy)}/kWh',
                                          style: Theme.of(context)
                                              .textTheme
                                              .titleMedium
                                              ?.copyWith(
                                                color: PowerMeColors.teal,
                                              ),
                                        )
                                      else
                                        Text(
                                          copy.text(
                                            'Chưa rõ giá hiện tại',
                                            'Current price unknown',
                                          ),
                                        ),
                                      if (selected.roadEstimate != null)
                                        Text(
                                          '${roadDistance(selected.roadEstimate!.distanceM, copy)} · ${roadTravelTime(selected.roadEstimate!.durationSeconds, copy)}',
                                        ),
                                      TextButton(
                                        onPressed: () => openStation(
                                          context,
                                          ref,
                                          selected.station,
                                        ),
                                        child: Text(
                                          copy.text(
                                            'Xem trạm và chọn súng',
                                            'View station and select connector',
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          pages(),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _listMode(
    AppCopy copy,
    DiscoverySearch input,
    AsyncValue<StationSearchPage> results,
    List<StationSearchHit> hits,
    DiscoveryContextState discovery,
  ) {
    void submit({bool refresh = true}) {
      FocusScope.of(context).unfocus();
      if (refresh && _text.text.trim() == _query && _page == 1) {
        ref.invalidate(discoverySearchProvider(input));
      }
      _change(() => _query = _text.text.trim());
    }

    return DiscoveryPage(
      title: copy.text('Tìm trạm sạc', 'Find stations'),
      copy: copy,
      backLocation: null,
      branded: _showMap,
      children: [
        Row(
          children: [
            Expanded(
              child: TextField(
                key: const Key('station-search-query'),
                focusNode: _editFocus,
                controller: _text,
                textInputAction: TextInputAction.search,
                maxLength: 120,
                decoration: InputDecoration(
                  labelText: copy.text(
                    'Tên trạm hoặc địa chỉ',
                    'Station or address',
                  ),
                  counterText: '',
                  suffixIcon: ValueListenableBuilder(
                    valueListenable: _text,
                    builder: (context, value, _) => value.text.isEmpty
                        ? const SizedBox.shrink()
                        : IconButton(
                            key: const Key('clear-station-search'),
                            tooltip: copy.text('Xóa từ khóa', 'Clear search'),
                            onPressed: () {
                              _text.clear();
                              submit(refresh: false);
                            },
                            icon: const Icon(Icons.close_rounded),
                          ),
                  ),
                ),
                onSubmitted: (_) => submit(),
              ),
            ),
            const SizedBox(width: 8),
            SizedBox.square(
              dimension: 48,
              child: IconButton.filledTonal(
                key: const Key('submit-station-search'),
                tooltip: copy.text('Tìm trạm', 'Find stations'),
                icon: const Icon(Icons.search_rounded),
                onPressed: submit,
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        const DiscoveryOriginSelector(compact: true),
        const SizedBox(height: 8),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: [
              for (final option in SearchAvailability.values)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    key: ValueKey('station-availability-${option.apiValue}'),
                    label: Text(_availabilityText(option, copy)),
                    selected: option == _availability,
                    selectedColor: PowerMeColors.gold,
                    checkmarkColor: PowerMeColors.black,
                    labelStyle: Theme.of(context).textTheme.labelLarge
                        ?.copyWith(
                          color: option == _availability
                              ? PowerMeColors.black
                              : PowerMeColors.text,
                        ),
                    materialTapTargetSize: MaterialTapTargetSize.padded,
                    onSelected: (_) => setState(() {
                      _availability = option;
                      _page = 1;
                    }),
                    shape: const StadiumBorder(),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 8),
        LayoutBuilder(
          builder: (context, constraints) {
            final suggest = FilledButton.tonalIcon(
              key: const Key('open-suggestions'),
              onPressed: () => context.push('/suggestions'),
              style: FilledButton.styleFrom(
                visualDensity: VisualDensity.standard,
                padding: const EdgeInsets.symmetric(horizontal: 12),
              ),
              icon: const Icon(Icons.auto_awesome_outlined),
              label: Text(copy.text('Gợi ý trạm', 'Suggestions')),
            );
            final toggle = OutlinedButton.icon(
              key: const Key('toggle-station-map'),
              onPressed: () => setState(() => _showMap = !_showMap),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(48, 48),
                visualDensity: VisualDensity.standard,
                padding: const EdgeInsets.symmetric(horizontal: 12),
              ),
              icon: Icon(
                _showMap ? Icons.view_list_outlined : Icons.map_outlined,
              ),
              label: Text(
                _showMap
                    ? copy.text('Xem danh sách', 'Show list')
                    : copy.text('Xem bản đồ', 'Show map'),
              ),
            );
            final textScale = MediaQuery.textScalerOf(context).scale(14) / 14;
            if (constraints.maxWidth >= 320 * textScale) {
              return Row(
                children: [
                  Expanded(child: suggest),
                  const SizedBox(width: 8),
                  Expanded(child: toggle),
                ],
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [suggest, const SizedBox(height: 8), toggle],
            );
          },
        ),
        const SizedBox(height: 8),
        if (_showMap) ...[
          DiscoveryMap(
            height: 200,
            stations: hits.map((hit) => hit.station).toList(growable: false),
            origin: discovery.origin?.location,
            onSelect: (id) {
              final hit = hits.where((hit) => hit.station.id == id).firstOrNull;
              if (hit != null) openStation(context, ref, hit.station);
            },
          ),
          const SizedBox(height: 8),
        ],
        ...results.when(
          skipLoadingOnRefresh: false,
          skipLoadingOnReload: false,
          loading: () => const <Widget>[LinearProgressIndicator()],
          error: (error, _) => <Widget>[
            DiscoveryRetry(
              message: roadError(
                error,
                copy,
                fallback: copy.text(
                  'Không tải được danh sách trạm.',
                  'Could not load the station list.',
                ),
                invalid: copy.text(
                  'Hãy sửa từ khóa hoặc bộ lọc tìm trạm.',
                  'Edit the station search keyword or filters.',
                ),
              ),
              copy: copy,
              retry: canRetryDiscovery(error)
                  ? () => ref.invalidate(discoverySearchProvider(input))
                  : null,
              edit: invalidDiscoveryInput(error)
                  ? _editFocus.requestFocus
                  : null,
              editLabel: copy.text('Sửa từ khóa', 'Edit search'),
            ),
          ],
          data: (page) {
            final content = <Widget>[
              DiscoveryHeading(
                copy.text(
                  '${page.total} trạm phù hợp',
                  '${page.total} matching stations',
                ),
                Icons.ev_station_outlined,
              ),
              if (page.items.isEmpty) ...[
                const SizedBox(height: 12),
                Text(
                  copy.text(
                    'Không tìm thấy trạm trên trang này. Hãy đổi từ khóa hoặc bộ lọc.',
                    'No stations on this page. Try a different search or filter.',
                  ),
                ),
              ],
              for (final hit in page.items)
                _StationResult(
                  key: ValueKey(hit.station.id),
                  hit: hit,
                  copy: copy,
                  onTap: () => openStation(context, ref, hit.station),
                ),
            ];
            return [
              if (_showMap)
                Column(
                  key: const Key('station-map-results'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: content,
                )
              else
                ...content,
              if (page.hasNext || _page > 1)
                Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 8,
                  children: [
                    OutlinedButton(
                      onPressed: _page > 1
                          ? () => setState(() => _page--)
                          : null,
                      child: Text(copy.text('Trang trước', 'Previous')),
                    ),
                    Text(copy.text('Trang $_page', 'Page $_page')),
                    OutlinedButton(
                      key: const Key('next-station-page'),
                      onPressed: page.hasNext
                          ? () => setState(() => _page++)
                          : null,
                      child: Text(copy.text('Trang sau', 'Next')),
                    ),
                  ],
                ),
            ];
          },
        ),
      ],
    );
  }
}

Widget statusMapUnavailable(AppCopy copy) => Padding(
  padding: const EdgeInsets.all(20),
  child: Text(
    copy.text('Bản đồ hiện không khả dụng.', 'Map currently unavailable.'),
  ),
);

class _StationResult extends StatelessWidget {
  const _StationResult({
    super.key,
    required this.hit,
    required this.copy,
    required this.onTap,
  });

  final StationSearchHit hit;
  final AppCopy copy;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final station = hit.station;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InkWell(
              key: ValueKey('station-result-${hit.station.id}'),
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: DiscoveryStationTitle(
                  station: station,
                  copy: copy,
                  metadata: AvailablePortsBadge(station, copy),
                  trailing: const Icon(
                    Icons.chevron_right_rounded,
                    size: 20,
                    color: PowerMeColors.gold,
                  ),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
              child: InlineStationRoad(station: station, copy: copy),
            ),
          ],
        ),
      ),
    );
  }
}

String _availabilityText(SearchAvailability value, AppCopy copy) =>
    switch (value) {
      SearchAvailability.all => copy.text('Tất cả', 'All statuses'),
      SearchAvailability.available => copy.text('Có thể sạc', 'Available'),
      SearchAvailability.inUse => copy.text('Đang sử dụng', 'In use'),
      SearchAvailability.freeingSoon => copy.text('Sắp trống', 'Freeing soon'),
      SearchAvailability.unavailable => copy.text(
        'Không khả dụng',
        'Unavailable',
      ),
      SearchAvailability.offline => copy.text('Mất kết nối', 'Offline'),
    };
