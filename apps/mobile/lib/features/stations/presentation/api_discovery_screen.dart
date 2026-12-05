import 'station_search_filter_page.dart';
import '../application/discovery_sharing_consent.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../app/composition/vietmap_config.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/format.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/brand_mark.dart';
import '../../../core/widgets/app_page.dart';
import '../../reservations/presentation/reservation_screens.dart';
import '../application/station_discovery_controller.dart';
import '../application/map_location_controller.dart';
import '../domain/station_discovery.dart';
import '../domain/map_location.dart';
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
    if (vehicle.isNotEmpty) {
      return _StationSearch(
        key: ValueKey((ref.watch(discoverySessionProvider).scope, vehicle)),
      );
    }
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
  final _mapResultsScroll = ScrollController();
  String _query = '';
  int _page = 1;
  SearchAvailability _availability = SearchAvailability.available;
  StationSearchSort _sort = StationSearchSort.nearest;
  ChargingSpeed? _speed;
  int _searchIntent = 0;
  bool _nearestBusy = false;
  bool _originRefreshing = false;
  Future<void>? _initialLocation;
  bool _showMap = true;
  bool _showFilters = false;
  String? _selected;
  String? _nearestError;
  @override
  void dispose() {
    _text.dispose();
    _editFocus.dispose();
    _mapResultsScroll.dispose();
    super.dispose();
  }

  void _change(VoidCallback action) {
    ++_searchIntent;
    ref.read(selectedDiscoveryStationProvider.notifier).clear();
    setState(() {
      action();
      _page = 1;
      _selected = null;
    });
  }

  @override
  void initState() {
    super.initState();
    final consent = ref.read(discoverySharingConsentProvider);
    _originRefreshing =
        consent.isLoading ||
        (consent.value == true &&
            ref.read(discoveryContextProvider).origin?.address == null);
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      final session = ref.read(discoverySessionProvider);
      final accepted =
          ref.read(discoverySharingConsentProvider).value ??
          await ref.read(
            discoveryStoredSharingConsentProvider(
              session.scope.principalId,
            ).future,
          );
      if (!mounted || session != ref.read(discoverySessionProvider)) return;
      if (accepted == true) {
        _nearest(ref.read(discoveryCopyProvider), refreshLocation: true);
      } else {
        setState(() => _originRefreshing = false);
        _initialLocation = ref
            .read(mapLocationControllerProvider.notifier)
            .locate();
      }
    });
  }

  void _search(AppCopy copy) {
    ++_searchIntent;
    setState(() {
      if (_sort != StationSearchSort.all ||
          _speed != null ||
          _availability != SearchAvailability.all) {
        _page = 1;
      }
      _showMap = false;
      _availability = SearchAvailability.all;
      _sort = StationSearchSort.all;
      _speed = null;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && !_showMap) _editFocus.requestFocus();
    });
  }

  Future<bool> _nearest(
    AppCopy copy, {
    bool consentGiven = false,
    bool refreshLocation = false,
  }) async {
    if (_nearestBusy) return false;
    final session = ref.read(discoverySessionProvider);
    final intent = _searchIntent;
    bool current() => mounted && session == ref.read(discoverySessionProvider);
    setState(() => _nearestBusy = true);
    try {
      if (ref.read(discoverySharingConsentProvider).value != true) {
        final accepted = consentGiven
            ? true
            : await showDialog<bool>(
                context: context,
                builder: (context) => AlertDialog(
                  scrollable: true,
                  title: Text(
                    copy.text(
                      'Tìm gần nhất theo đường bộ?',
                      'Find nearest by road?',
                    ),
                  ),
                  content: Text(
                    '${originSharingDisclosure(copy)}\n\n${roadDisclosure(copy)}',
                  ),
                  actions: [
                    TextButton(
                      onPressed: () => Navigator.pop(context, false),
                      child: Text(copy.text('Đóng', 'Close')),
                    ),
                    FilledButton(
                      key: const Key('confirm-nearest-consent'),
                      onPressed: () => Navigator.pop(context, true),
                      child: Text(copy.text('Đồng ý', 'Agree')),
                    ),
                  ],
                ),
              );
        if (accepted != true || !current()) return false;
        await ref
            .read(discoverySharingChoicesProvider.notifier)
            .accept(session.scope);
      }
      if (!current() ||
          ref.read(discoverySharingConsentProvider).value != true) {
        return false;
      }
      var origin = ref.read(discoveryContextProvider).origin;
      if (origin == null || (refreshLocation && origin.address == null)) {
        setState(() => _originRefreshing = true);
        final controller = ref.read(discoveryContextProvider.notifier);
        // A cached device origin cannot bypass a fresh permission/GPS check.
        if (origin != null) controller.clearOrigin();
        await _initialLocation;
        _initialLocation = null;
        if (!current()) return false;
        final updated = await controller.locate(shareOriginWithPowerMe: true);
        if (!current() || !updated) return false;
        origin = ref.read(discoveryContextProvider).origin;
      }
      if (!current() ||
          origin == null ||
          !identical(origin, ref.read(discoveryContextProvider).origin)) {
        return false;
      }
      if (intent != _searchIntent ||
          (refreshLocation && _sort != StationSearchSort.nearest)) {
        return false;
      }
      _change(() {
        _sort = StationSearchSort.nearest;
        _speed = null;
        _nearestError = null;
        _availability = SearchAvailability.available;
      });
      return true;
    } catch (error) {
      if (current()) setState(() => _nearestError = locationError(error, copy));
      return false;
    } finally {
      if (mounted) {
        setState(() {
          _nearestBusy = false;
          _originRefreshing = false;
        });
      }
    }
  }

  Widget _originRequired(AppCopy copy) {
    final accepted = ref.watch(discoverySharingConsentProvider).value == true;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              _nearestError ??
                  (accepted
                      ? copy.text(
                          'Chọn điểm đi để tìm trạm gần nhất.',
                          'Choose a starting point to find nearest stations.',
                        )
                      : copy.text(
                          'Chọn điểm đi và đồng ý chia sẻ để tìm trạm gần nhất.',
                          'Choose a starting point and agree to sharing to find nearest stations.',
                        )),
            ),
            if (!accepted) Text(originSharingDisclosure(copy)),
            if (!accepted) Text(roadDisclosure(copy)),
            const SizedBox(height: 12),
            FilledButton(
              key: const Key('nearest-use-location'),
              onPressed: _nearestBusy
                  ? null
                  : () => _nearest(copy, consentGiven: true),
              child: Text(
                accepted
                    ? copy.text('Tìm gần nhất', 'Find nearest')
                    : copy.text(
                        'Đồng ý và tìm gần nhất',
                        'Agree and find nearest',
                      ),
              ),
            ),
            const SizedBox(height: 12),
            OutlinedButton(
              key: const Key('nearest-manual-origin'),
              onPressed: _nearestBusy
                  ? null
                  : () async {
                      await showDiscoveryOriginPicker(context);
                      if (mounted &&
                          ref.read(discoveryContextProvider).origin != null) {
                        await _nearest(copy);
                      }
                    },
              child: Text(
                copy.text(
                  'Chọn điểm đi thủ công',
                  'Choose starting point manually',
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _chips(AppCopy copy) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    child: Row(
      children: [
        _chip(
          'station-filter-all',
          copy.text('Tất cả', 'All'),
          _sort == StationSearchSort.all && _speed == null,
          () => _change(() {
            _sort = StationSearchSort.all;
            _speed = null;
            _availability = SearchAvailability.all;
            _showMap = false;
          }),
        ),
        _chip(
          'station-sort-nearest',
          copy.text('Gần nhất', 'Nearest'),
          _sort == StationSearchSort.nearest,
          () => _nearest(copy),
        ),
        _chip(
          'station-sort-price',
          copy.text('Giá tốt nhất', 'Best price'),
          _sort == StationSearchSort.price,
          () => _change(() {
            _sort = StationSearchSort.price;
            _speed = null;
            _availability = SearchAvailability.available;
          }),
        ),
        _chip(
          'station-filter-ultra',
          copy.text('Siêu nhanh · DC ≥150 kW', 'Ultra-fast · DC ≥150 kW'),
          _speed != null,
          () => _change(() {
            _sort = StationSearchSort.all;
            _speed = ChargingSpeed.ultraFast;
            _availability = SearchAvailability.available;
          }),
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
    final accepted = ref.watch(discoverySharingConsentProvider).value == true;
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
      origin: _originRefreshing ? null : discovery.origin,
      smart: null,
      consentToRoute:
          _sort == StationSearchSort.nearest &&
          discovery.origin != null &&
          accepted &&
          !_originRefreshing,
    );
    final location = ref.watch(mapLocationControllerProvider);
    final ready =
        _sort != StationSearchSort.nearest ||
        (discovery.origin != null && accepted && !_originRefreshing);
    final results = ready
        ? ref.watch(discoverySearchProvider(input))
        : const AsyncValue<StationSearchPage>.loading();
    final hits = results.isLoading
        ? const <StationSearchHit>[]
        : results.value?.items ?? const <StationSearchHit>[];
    final selected =
        hits.where((x) => x.station.id == _selected).firstOrNull ??
        hits.firstOrNull;
    Widget status() => !ready
        ? Column(
            children: [
              if (location.busy)
                Text(copy.text('Đang xác định vị trí…', 'Locating…')),
              if (location.issue != null)
                Text(locationError(LocationFailure(location.issue!), copy)),
              if (_originRefreshing)
                const LinearProgressIndicator()
              else
                _originRequired(copy),
            ],
          )
        : results.when(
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
                      onPressed: () =>
                          ref.invalidate(discoverySearchProvider(input)),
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
                        copy.text(
                          'Không có trạm phù hợp.',
                          'No matching stations.',
                        ),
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
          child: Column(
            children: [
              Expanded(
                child: LayoutBuilder(
                  builder: (context, box) {
                    final large =
                        MediaQuery.textScalerOf(context).scale(14) > 20;
                    return Stack(
                      key: const Key('station-fullscreen-map'),
                      children: [
                        Positioned.fill(
                          top: large ? 144 : 0,
                          bottom: large ? box.maxHeight * .52 + 16 : 0,
                          child: config?.configured == true
                              ? VietmapSurface(
                                  config: config!,
                                  padding: const EdgeInsets.only(bottom: 180),
                                  fitResults: true,
                                  showDeviceLocation:
                                      accepted && !_originRefreshing,
                                  selectedId: selected?.station.id,
                                  stations: hits
                                      .map((x) => x.station)
                                      .toList(growable: false),
                                  origin: _originRefreshing
                                      ? null
                                      : discovery.origin?.location,
                                  onSelect: (id) =>
                                      setState(() => _selected = id),
                                  copy: copy,
                                )
                              : Center(child: statusMapUnavailable(copy)),
                        ),
                        Positioned(
                          top: 8,
                          right: 20,
                          left: large ? 20 : null,
                          child: Wrap(
                            direction: large ? Axis.horizontal : Axis.vertical,
                            alignment: WrapAlignment.end,
                            crossAxisAlignment: WrapCrossAlignment.end,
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
                                tooltip: copy.text(
                                  'Vị trí của tôi',
                                  'My location',
                                ),
                                onPressed: _nearestBusy
                                    ? null
                                    : () => ref
                                          .read(
                                            mapLocationControllerProvider
                                                .notifier,
                                          )
                                          .locate(),
                                icon: const Icon(Icons.my_location),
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
                              maxHeight: large
                                  ? box.maxHeight * .52
                                  : (box.maxHeight - 270).clamp(
                                      80.0,
                                      box.maxHeight * .62,
                                    ),
                            ),
                            child: Scrollbar(
                              controller: _mapResultsScroll,
                              thumbVisibility: true,
                              child: SingleChildScrollView(
                                controller: _mapResultsScroll,
                                padding: const EdgeInsets.only(right: 8),
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    if (large)
                                      Text(
                                        copy.text(
                                          'Bộ lọc và trạm · cuộn để xem thêm',
                                          'Filters and station · scroll for more',
                                        ),
                                        style: Theme.of(
                                          context,
                                        ).textTheme.bodySmall,
                                      ),
                                    const ActiveReservationBanner(),

                                    status(),
                                    if (selected != null)
                                      Card(
                                        key: const Key('selected-station-card'),
                                        child: InkWell(
                                          onTap: () => openStation(
                                            context,
                                            ref,
                                            selected.station,
                                          ),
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
                                                if (selected
                                                        .station
                                                        .tariff
                                                        ?.current !=
                                                    null)
                                                  Text(
                                                    '${vnd(selected.station.tariff!.current!.pricePerKwhVnd, copy: copy)}/kWh',
                                                    style: Theme.of(context)
                                                        .textTheme
                                                        .titleMedium
                                                        ?.copyWith(
                                                          color: PowerMeColors
                                                              .teal,
                                                        ),
                                                  )
                                                else
                                                  Text(
                                                    copy.text(
                                                      'Chưa rõ giá hiện tại',
                                                      'Current price unknown',
                                                    ),
                                                  ),
                                                if (selected.roadEstimate !=
                                                    null)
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
                        ),
                      ],
                    );
                  },
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
                child: _chips(copy),
              ),
            ],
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
    final ready = _sort != StationSearchSort.nearest || input.consentToRoute;
    void submit({bool refresh = true}) {
      FocusScope.of(context).unfocus();
      if (ready && refresh && _text.text.trim() == _query && _page == 1) {
        ref.invalidate(discoverySearchProvider(input));
      }
      _change(() => _query = _text.text.trim());
    }

    if (_showFilters) {
      final filterSession = ref.read(discoverySessionProvider);
      return StationSearchFilterPage(
        copy: copy,
        initial: (sort: _sort, speed: _speed, availability: _availability),
        statusLabel: (status) => _availabilityText(status, copy),
        onBack: () => setState(() => _showFilters = false),
        onApply: (draft) async {
          if (!mounted || filterSession != ref.read(discoverySessionProvider)) {
            return false;
          }
          if (draft.sort == StationSearchSort.nearest) {
            if (!await _nearest(copy)) {
              return false;
            }
            if (!mounted) return false;
            setState(() => _showFilters = false);
          } else {
            _change(() {
              _sort = draft.sort;
              _speed = draft.speed;
              _availability = draft.availability;
              _showFilters = false;
            });
          }
          return true;
        },
      );
    }
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, result) {
        if (!didPop) setState(() => _showMap = true);
      },
      child: Scaffold(
        key: const Key('station-search-page'),
        appBar: AppBar(
          leading: IconButton(
            key: const Key('station-search-back'),
            tooltip: copy.back,
            icon: const Icon(Icons.arrow_back),
            onPressed: () => setState(() => _showMap = true),
          ),
          title: Text(copy.text('Tìm trạm sạc', 'Find stations')),
        ),
        body: AppPage(
          children: [
            const ActiveReservationBanner(),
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
                      prefixIcon: IconButton(
                        key: const Key('submit-station-search'),
                        tooltip: copy.text('Tìm trạm', 'Find stations'),
                        onPressed: submit,
                        icon: const Icon(Icons.search),
                      ),
                      suffixIcon: ValueListenableBuilder(
                        valueListenable: _text,
                        builder: (context, value, _) => value.text.isEmpty
                            ? const SizedBox.shrink()
                            : IconButton(
                                key: const Key('clear-station-search'),
                                tooltip: copy.text(
                                  'Xóa từ khóa',
                                  'Clear search',
                                ),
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
                    key: const Key('station-list-filters'),
                    tooltip: copy.text('Bộ lọc', 'Filters'),
                    icon: const Icon(Icons.tune),
                    onPressed: () {
                      FocusScope.of(context).unfocus();
                      setState(() => _showFilters = true);
                    },
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            const DiscoveryOriginSelector(compact: true),
            const SizedBox(height: 8),
            FilledButton.tonalIcon(
              key: const Key('open-suggestions'),
              onPressed: () => context.push('/suggestions'),
              icon: const Icon(Icons.auto_awesome_outlined),
              label: Text(copy.text('Gợi ý trạm', 'Suggestions')),
            ),
            const SizedBox(height: 8),
            Text(
              '${_speed != null ? copy.text('Siêu nhanh · DC ≥150 kW', 'Ultra-fast · DC ≥150 kW') : switch (_sort) {
                      StationSearchSort.nearest => copy.text('Gần nhất', 'Nearest'),
                      StationSearchSort.price => copy.text('Giá tốt nhất', 'Best price'),
                      _ => copy.text('Tất cả', 'All'),
                    }} · ${_availabilityText(_availability, copy)}',
              key: const Key('station-filter-summary'),
            ),
            if (!ready) _originRequired(copy),
            if (ready)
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
        ),
      ),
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
