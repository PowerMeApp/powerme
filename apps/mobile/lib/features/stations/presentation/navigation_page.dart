import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../app/composition/vietmap_config.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/flow_page.dart';
import '../application/map_location_controller.dart';
import '../application/navigation_controller.dart';
import '../domain/map_location.dart';
import '../domain/station_navigation.dart';
import 'api_discovery_components.dart';
import 'road_format.dart';
import 'station_maps_button.dart';

typedef NavigationSurfaceBuilder =
    Widget Function(
      NavigationController controller, {
      required String styleUrl,
      required String language,
    });
final navigationSurfaceBuilderProvider = Provider<NavigationSurfaceBuilder>(
  (ref) => throw StateError('Native navigation surface not composed'),
);

class NavigationPage extends ConsumerStatefulWidget {
  const NavigationPage({super.key, required this.target});
  final NavigationTarget target;
  @override
  ConsumerState<NavigationPage> createState() => _NavigationPageState();
}

class _NavigationPageState extends ConsumerState<NavigationPage>
    with WidgetsBindingObserver {
  late final NavigationController _controller;
  bool _consent = false, _exiting = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _controller = NavigationController(
      target: widget.target,
      repository: ref.read(navigationRepositoryProvider),
      location: ref.read(mapLocationRepositoryProvider),
      isCurrent: () =>
          mounted && ref.read(navigationTargetAllowedProvider(widget.target)),
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _controller.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Permission dialogs are inactive; genuine background transitions end the trip.
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden ||
        state == AppLifecycleState.detached) {
      _consent = false;
      _controller.suspend();
    }
  }

  Future<void> _exit() async {
    if (_exiting) return;
    _exiting = true;
    await _controller.stop();
    if (mounted) context.go('/station/${widget.target.station.id}');
  }

  @override
  Widget build(BuildContext context) {
    final copy = ref.watch(discoveryCopyProvider);
    final allowed = ref.watch(navigationTargetAllowedProvider(widget.target));
    ref.listen(navigationTargetAllowedProvider(widget.target), (_, next) {
      if (!next) _controller.stop();
    });
    if (!allowed) return const SizedBox.shrink();
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _exit();
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(
            copy.text('Dẫn đường', 'Navigation'),
            style: Theme.of(context).textTheme.titleLarge,
          ),
          leading: IconButton(
            tooltip: copy.text('Quay lại', 'Back'),
            onPressed: _exit,
            icon: const Icon(Icons.arrow_back),
          ),
        ),
        body: SafeArea(
          child: ListenableBuilder(
            listenable: _controller,
            builder: (context, _) {
              final phase = _controller.phase;
              final progress = _controller.progress;
              final showMap = _controller.showSurface;
              final largeText = MediaQuery.textScalerOf(context).scale(14) > 20;
              final status = _status(phase, copy, _controller.locationIssue);
              return Column(
                children: [
                  Expanded(
                    child: showMap
                        ? LayoutBuilder(
                            builder: (context, constraints) => Stack(
                              children: [
                                Positioned.fill(
                                  child:
                                      ref.read(
                                        navigationSurfaceBuilderProvider,
                                      )(
                                        _controller,
                                        styleUrl: ref
                                            .read(vietmapConfigProvider)!
                                            .styleUrl,
                                        language: copy.text('vi', 'en'),
                                      ),
                                ),
                                Positioned(
                                  top: 12,
                                  left: 16,
                                  right: 16,
                                  child: ConstrainedBox(
                                    constraints: BoxConstraints(
                                      maxHeight: constraints.maxHeight * .48,
                                    ),
                                    child: HeroCard(
                                      accent: PowerMeColors.teal,
                                      padding: const EdgeInsets.all(16),
                                      child: SingleChildScrollView(
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Row(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.start,
                                              children: [
                                                Icon(
                                                  _turnIcon(progress?.modifier),
                                                  size: 36,
                                                  color: PowerMeColors.teal,
                                                ),
                                                const SizedBox(width: 12),
                                                Expanded(
                                                  child: Column(
                                                    crossAxisAlignment:
                                                        CrossAxisAlignment
                                                            .start,
                                                    children: [
                                                      if (progress
                                                              ?.distanceToNextTurn
                                                          case final distance?)
                                                        Text(
                                                          roadDistance(
                                                            distance,
                                                            copy,
                                                          ),
                                                          style:
                                                              Theme.of(context)
                                                                  .textTheme
                                                                  .headlineSmall,
                                                        ),
                                                      Semantics(
                                                        liveRegion: true,
                                                        child: Text(
                                                          phase ==
                                                                      NavigationPhase
                                                                          .rerouting ||
                                                                  _controller
                                                                      .closing
                                                              ? status
                                                              : progress?.instruction ??
                                                                    status,
                                                          style:
                                                              Theme.of(context)
                                                                  .textTheme
                                                                  .titleMedium,
                                                        ),
                                                      ),
                                                    ],
                                                  ),
                                                ),
                                              ],
                                            ),
                                            const SizedBox(height: 8),
                                            Text(
                                              widget.target.station.name,
                                              style: Theme.of(
                                                context,
                                              ).textTheme.bodySmall,
                                            ),
                                          ],
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          )
                        : ListView(
                            padding: const EdgeInsets.all(20),
                            children: [
                              HeroCard(
                                accent: PowerMeColors.gold,
                                padding: const EdgeInsets.all(20),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    const Icon(
                                      Icons.navigation_rounded,
                                      color: PowerMeColors.teal,
                                      size: 32,
                                    ),
                                    const SizedBox(height: 12),
                                    Text(
                                      widget.target.station.name,
                                      style: Theme.of(
                                        context,
                                      ).textTheme.titleLarge,
                                    ),
                                    const SizedBox(height: 12),
                                    Semantics(
                                      liveRegion: true,
                                      child: Text(status),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(height: 16),
                              if (_controller.busy || _controller.closing)
                                const LinearProgressIndicator()
                              else if (phase == NavigationPhase.arrived)
                                FilledButton.icon(
                                  key: const Key('navigation-arrival-qr'),
                                  onPressed: () => context.go('/scan'),
                                  icon: const Icon(Icons.qr_code_scanner),
                                  label: Text(
                                    copy.text(
                                      'Quét QR tại trạm',
                                      'Scan QR at the station',
                                    ),
                                  ),
                                )
                              else if (_controller.failure ==
                                      NavigationFailure.unconfigured ||
                                  _controller.failure ==
                                      NavigationFailure.credentials)
                                InfoCard(
                                  children: [
                                    Text(
                                      copy.text(
                                        'Bạn có thể dùng ứng dụng bản đồ để tiếp tục đến trạm.',
                                        'Use the map app to continue to the station.',
                                      ),
                                    ),
                                  ],
                                )
                              else ...[
                                CheckboxListTile(
                                  key: const Key('navigation-consent'),
                                  value: _consent,
                                  contentPadding: EdgeInsets.zero,
                                  controlAffinity:
                                      ListTileControlAffinity.leading,
                                  onChanged: (v) =>
                                      setState(() => _consent = v == true),
                                  title: Text(
                                    copy.text(
                                      'Đồng ý chia sẻ vị trí GPS với PowerMe và Vietmap để dẫn đường khi mở màn hình này.',
                                      'Share GPS location with PowerMe and Vietmap for navigation while this screen is open.',
                                    ),
                                  ),
                                ),
                                FilledButton.icon(
                                  key: const Key('navigation-start'),
                                  onPressed: _consent
                                      ? () =>
                                            _controller.start(consent: _consent)
                                      : null,
                                  icon: const Icon(Icons.navigation),
                                  label: Text(
                                    copy.text(
                                      'Bắt đầu dẫn đường',
                                      'Start navigation',
                                    ),
                                  ),
                                ),
                              ],
                            ],
                          ),
                  ),
                  DecoratedBox(
                    decoration: const BoxDecoration(
                      color: PowerMeColors.graphite,
                    ),
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(20, 12, 20, 12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (showMap && progress != null) ...[
                            Wrap(
                              spacing: 16,
                              runSpacing: 4,
                              alignment: WrapAlignment.center,
                              children: [
                                if (progress.durationRemaining
                                    case final duration?)
                                  Text(
                                    roadTravelTime(duration.ceil(), copy),
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleMedium
                                        ?.copyWith(color: PowerMeColors.gold),
                                  ),
                                if (progress.distanceRemaining
                                    case final distance?)
                                  Text(roadDistance(distance, copy)),
                              ],
                            ),
                            const SizedBox(height: 8),
                          ],
                          if (showMap && largeText)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: _mapControls(copy),
                              ),
                            ),
                          if (showMap ||
                              _controller.busy ||
                              _controller.closing)
                            Row(
                              children: [
                                if (showMap && !largeText)
                                  ..._mapControls(copy),
                                Expanded(
                                  child: OutlinedButton(
                                    key: const Key('navigation-stop'),
                                    onPressed: _controller.closing
                                        ? null
                                        : _exit,
                                    child: Text(
                                      _controller.busy
                                          ? copy.text('Hủy', 'Cancel')
                                          : copy.text(
                                              'Kết thúc',
                                              'End navigation',
                                            ),
                                      textAlign: TextAlign.center,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          const SizedBox(height: 4),
                          StationMapsButton(
                            destination: widget.target.station.location!,
                            copy: copy,
                            beforeOpen: () async {
                              _consent = false;
                              await _controller.stop(
                                as: NavigationPhase.suspended,
                              );
                            },
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  List<Widget> _mapControls(AppCopy copy) => [
    IconButton.filledTonal(
      key: const Key('navigation-recenter'),
      constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
      onPressed: _controller.closing ? null : _controller.recenter,
      tooltip: copy.text('Về vị trí', 'Recenter'),
      icon: const Icon(Icons.my_location),
    ),
    const SizedBox(width: 8),
    IconButton.filledTonal(
      key: const Key('navigation-mute'),
      constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
      onPressed: _controller.closing ? null : _controller.toggleMute,
      tooltip: _controller.muted
          ? copy.text('Bật tiếng', 'Unmute')
          : copy.text('Tắt tiếng', 'Mute'),
      icon: Icon(_controller.muted ? Icons.volume_off : Icons.volume_up),
    ),
    const SizedBox(width: 12),
  ];

  IconData _turnIcon(String? modifier) => switch (modifier) {
    'left' || 'slight left' || 'sharp left' => Icons.turn_left,
    'right' || 'slight right' || 'sharp right' => Icons.turn_right,
    'uturn' => Icons.u_turn_left,
    _ => Icons.straight,
  };
  String _status(NavigationPhase phase, AppCopy copy, LocationIssue? issue) {
    if (phase == NavigationPhase.failed && issue != null) {
      return switch (issue) {
        LocationIssue.serviceOff => copy.text(
          'Hãy bật vị trí GPS rồi thử lại.',
          'Turn on GPS location and try again.',
        ),
        LocationIssue.denied || LocationIssue.deniedForever => copy.text(
          'Hãy cho phép truy cập vị trí trong cài đặt rồi thử lại.',
          'Allow location access in settings and try again.',
        ),
        _ => copy.text(
          'Chưa lấy được vị trí GPS. Hãy thử lại.',
          'GPS location unavailable. Please try again.',
        ),
      };
    }
    if (phase == NavigationPhase.failed &&
        _controller.failure != null &&
        _controller.failure != NavigationFailure.unavailable) {
      return copy.text(
        'Dẫn đường trong ứng dụng hiện chưa sẵn sàng.',
        'In-app navigation is currently unavailable.',
      );
    }
    return switch (phase) {
      NavigationPhase.locating => copy.text(
        'Đang lấy vị trí GPS…',
        'Getting GPS location…',
      ),
      NavigationPhase.creating ||
      NavigationPhase.ready ||
      NavigationPhase.building => copy.text(
        'Đang chuẩn bị đường đi…',
        'Preparing directions…',
      ),
      NavigationPhase.guiding => copy.text(
        'Đang dẫn đường',
        'Navigation in progress',
      ),
      NavigationPhase.rerouting => copy.text(
        'Đang tìm lại đường đi…',
        'Recalculating route…',
      ),
      NavigationPhase.arrived => copy.text(
        'Bạn đã đến trạm. Hãy quét QR để chọn cổng sạc.',
        'You have arrived. Scan the QR to choose a connector.',
      ),
      NavigationPhase.failed => copy.text(
        'Không thể tiếp tục dẫn đường. Hãy thử lại hoặc mở ứng dụng bản đồ.',
        'Navigation unavailable. Try again or open the map app.',
      ),
      NavigationPhase.suspended => copy.text(
        'Dẫn đường đã tạm dừng. Xác nhận vị trí để bắt đầu lại.',
        'Navigation paused. Confirm location sharing to start again.',
      ),
      _ => copy.text(
        'Dẫn đường từ vị trí GPS hiện tại của bạn.',
        'Navigate from your current GPS location.',
      ),
    };
  }
}
