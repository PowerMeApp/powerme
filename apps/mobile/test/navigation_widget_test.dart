import 'package:driver_app/features/stations/domain/map_location.dart';
import 'dart:async';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/features/stations/presentation/station_maps_button.dart';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:driver_app/app/composition/vietmap_config.dart';
import 'package:driver_app/app/powerme_app.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/api/driver_api_session.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/auth/data/api_auth_repository.dart';
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/features/profile/data/api_profile_repository.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/stations/application/map_location_controller.dart';
import 'package:driver_app/features/stations/application/navigation_controller.dart';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import 'package:driver_app/features/stations/application/stations_controller.dart';
import 'package:driver_app/features/stations/data/api_station_repository.dart';
import 'package:driver_app/features/stations/domain/station_navigation.dart';
import 'package:driver_app/features/stations/presentation/navigation_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show config;
import 'navigation_controller_test.dart' as support;
import 'driver_discovery_fixture.dart' as discovery;

class Surface extends StatefulWidget {
  const Surface({super.key, required this.controller, required this.native});
  final NavigationController controller;
  final support.Native native;
  @override
  State<Surface> createState() => SurfaceState();
}

class SurfaceState extends State<Surface> {
  @override
  void initState() {
    super.initState();
    widget.controller.attach(widget.native);
    Future.microtask(() async {
      await widget.controller.mapReady(widget.native);
      widget.controller.routeBuilt(widget.native);
    });
  }

  @override
  Widget build(BuildContext context) =>
      const ColoredBox(color: Color(0xff26302e));
}

class Harness {
  Harness({support.Native? native}) : native = native ?? support.Native();
  final gps = support.Gps(), repo = support.Repo();
  final support.Native native;
  late ProviderContainer container;
  late NavigationTarget target;
  NavigationController? controller;
  late DriverApiFixture http;
  Future<void> open(
    WidgetTester tester, {
    double width = 390,
    double scale = 1,
    bool english = false,
  }) async {
    await tester.binding.setSurfaceSize(Size(width, 900));
    tester.platformDispatcher.textScaleFactorTestValue = scale;
    addTearDown(() => tester.binding.setSurfaceSize(null));
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    var defaultId = '9';
    http = DriverApiFixture(
      (r) async => switch ((r.method, r.path)) {
        ('POST', 'auth/login') => reply(200, tokens(accessA)),
        ('GET', 'me') => reply(
          200,
          account(
            id: '7',
            vehicles: [
              ownVehicle(isDefault: defaultId == '9'),
              ownVehicle(id: '10', isDefault: defaultId == '10'),
            ],
          ),
        ),
        ('PATCH', 'vehicles/10') => () {
          defaultId = '10';
          return reply(200, ownVehicle(id: '10'));
        }(),
        ('GET', 'stations') => reply(200, discovery.page([])),
        _ => throw StateError('Unexpected request in navigation test'),
      },
    );
    final session = DriverApiSession(config, adapter: http);
    addTearDown(session.dispose);
    await tester.runAsync(
      () => session.signIn('test@example.invalid', 'fixture password'),
    );
    await tester.pumpWidget(
      RepaintBoundary(
        key: const Key('navigation-capture'),
        child: ProviderScope(
          overrides: [
            apiRouterProvider.overrideWithValue(true),
            authRepositoryProvider.overrideWithValue(
              ApiAuthRepository(session, consentVersion: null),
            ),
            profileRepositoryProvider.overrideWithValue(
              ApiProfileRepository(session),
            ),
            stationRepositoryProvider.overrideWithValue(
              ApiStationRepository(session, '9'),
            ),
            navigationAvailableProvider.overrideWithValue(true),
            navigationRepositoryProvider.overrideWithValue(repo),
            mapLocationRepositoryProvider.overrideWithValue(gps),
            mapLocationControllerProvider.overrideWith(_MapStartup.new),
            vietmapConfigProvider.overrideWithValue(const VietmapConfig('')),
            navigationSurfaceBuilderProvider.overrideWithValue((
              c, {
              required styleUrl,
              required language,
            }) {
              controller = c;
              return Surface(
                key: ValueKey(c.surfaceLease!.id),
                controller: c,
                native: native,
              );
            }),
          ],
          child: const PowerMeApp(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    container = ProviderScope.containerOf(
      tester.element(find.byType(DriverAppShell)),
    );
    expect(
      (container.read(mapLocationControllerProvider.notifier) as _MapStartup)
          .calls,
      1,
    );
    expect(gps.calls, 0);
    if (english) {
      container
          .read(profileControllerProvider.notifier)
          .selectLanguage(AppLanguage.english);
    }
    container
        .read(selectedDiscoveryStationProvider.notifier)
        .select(support.station);
    final sessionScope = container.read(discoverySessionProvider);
    target = NavigationTarget(
      scope: sessionScope.scope,
      vehicleId: sessionScope.vehicleId,
      station: support.station,
    );
    container.read(routerProvider).go('/navigation', extra: target);
    await tester.pumpAndSettle();
  }

  Future<void> start(WidgetTester tester, {bool settle = true}) async {
    final consent = find.byKey(const Key('navigation-consent'));
    await tester.ensureVisible(consent);
    await tester.pump();
    await tester.tap(consent);
    await tester.pump();
    final start = find.byKey(const Key('navigation-start'));
    await tester.scrollUntilVisible(
      start,
      160,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(start);
    await tester.pump();
    await tester.tap(start);
    if (settle) {
      await tester.pumpAndSettle();
    } else {
      await tester.pump();
    }
  }
}

Future<void> capture(WidgetTester tester, String name) async {
  const output = String.fromEnvironment('NAVIGATION_CAPTURE');
  if (output.isEmpty) return;
  final boundary = tester.renderObject<RenderRepaintBoundary>(
    find.byKey(const Key('navigation-capture')),
  );
  await tester.runAsync(() async {
    final image = await boundary.toImage(pixelRatio: 1);
    final data = await image.toByteData(format: ui.ImageByteFormat.png);
    await File('$output/$name.png').parent.create(recursive: true);
    await File('$output/$name.png').writeAsBytes(data!.buffer.asUint8List());
    image.dispose();
  });
}

Future<void> loadFonts() async {
  const fonts = String.fromEnvironment('POWERME_PREVIEW_FONTS');
  if (fonts.isEmpty) return;
  for (final family in ['Roboto', 'Ahem']) {
    final loader = FontLoader(family);
    for (final weight in ['regular', 'medium', 'bold']) {
      loader.addFont(
        File(
          '$fonts/roboto-$weight.ttf',
        ).readAsBytes().then(ByteData.sublistView),
      );
    }
    await loader.load();
  }
  await (FontLoader('MaterialIcons')..addFont(
        File(
          '$fonts/materialicons-regular.otf',
        ).readAsBytes().then(ByteData.sublistView),
      ))
      .load();
}

void main() {
  for (final english in [false, true]) {
    testWidgets(
      'End exits to selected station after cleanup ${english ? 'EN' : 'VI'}',
      (tester) async {
        final native = support.DelayedNative();
        final h = Harness(native: native);
        await h.open(tester, english: english);
        await h.start(tester);
        final router = h.container.read(routerProvider);
        final end = find.byKey(const Key('navigation-stop'));
        expect(
          find.text(english ? 'End navigation' : 'Kết thúc'),
          findsOneWidget,
        );
        await tester.tap(end);
        await tester.tap(end);
        await tester.pump();
        expect(router.routeInformationProvider.value.uri.path, '/navigation');
        expect(find.byType(Surface), findsOneWidget);
        expect(native.disposals, 1);
        expect(h.repo.deleted, [support.lease().id]);
        native.completed.complete();
        await tester.pumpAndSettle();
        expect(router.routeInformationProvider.value.uri.path, '/station/31');
        expect(
          find.text(english ? 'Station details' : 'Chi tiết trạm'),
          findsOneWidget,
        );
        expect(find.byType(NavigationPage), findsNothing);
        expect(find.byKey(const Key('navigation-consent')), findsNothing);
        expect(native.disposals, 1);
        expect(h.repo.deleted, hasLength(1));
        expect(tester.takeException(), isNull);
      },
    );
  }
  testWidgets('End and header/system Back share one pending cleanup', (
    tester,
  ) async {
    final native = support.DelayedNative();
    final h = Harness(native: native);
    await h.open(tester);
    await h.start(tester);
    await tester.tap(find.byKey(const Key('navigation-stop')));
    await tester.pump();
    await tester.tap(find.byTooltip('Quay lại'));
    await tester.binding.handlePopRoute();
    await tester.pump();
    expect(find.byType(Surface), findsOneWidget);
    expect(native.disposals, 1);
    expect(h.repo.deleted, hasLength(1));
    native.completed.complete();
    await tester.pumpAndSettle();
    expect(
      h.container.read(routerProvider).routeInformationProvider.value.uri.path,
      '/station/31',
    );
    expect(find.byType(NavigationPage), findsNothing);
    expect(native.disposals, 1);
    expect(h.repo.deleted, hasLength(1));
    expect(tester.takeException(), isNull);
  });
  for (final pendingGps in [true, false]) {
    testWidgets(
      'Cancel exits and ignores late ${pendingGps ? 'GPS' : 'lease'}',
      (tester) async {
        final h = Harness();
        if (pendingGps) {
          h.gps.pending = Completer();
        } else {
          h.repo.pending = Completer();
        }
        await h.open(tester);
        await h.start(tester, settle: false);
        expect(find.text('Hủy'), findsOneWidget);
        expect(h.gps.calls, 1);
        expect(h.repo.creates, pendingGps ? 0 : 1);
        await tester.tap(find.byKey(const Key('navigation-stop')));
        await tester.pumpAndSettle();
        expect(
          h.container
              .read(routerProvider)
              .routeInformationProvider
              .value
              .uri
              .path,
          '/station/31',
        );
        if (pendingGps) {
          h.gps.pending!.complete(support.station.location!);
        } else {
          h.repo.pending!.complete(support.lease());
        }
        await tester.pumpAndSettle();
        expect(find.byType(NavigationPage), findsNothing);
        expect(find.byType(Surface), findsNothing);
        expect(h.native.builds, 0);
        expect(h.repo.creates, pendingGps ? 0 : 1);
        expect(h.repo.deleted, hasLength(pendingGps ? 0 : 1));
        expect(tester.takeException(), isNull);
      },
    );
  }
  testWidgets(
    'external map waits for native cleanup and ignores duplicate handoff taps',
    (tester) async {
      final cleanup = Completer<void>();
      var calls = 0, closes = 0;
      const channel = MethodChannel('powerme/station_maps');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls++;
            return true;
          });
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StationMapsButton(
              destination: support.station.location!,
              copy: const AppCopy(AppLanguage.english),
              beforeOpen: () {
                closes++;
                return cleanup.future;
              },
            ),
          ),
        ),
      );
      final button = find.byKey(const Key('open-station-maps'));
      await tester.tap(button);
      await tester.pump();
      await tester.tap(button);
      await tester.pump();
      expect(closes, 1);
      expect(calls, 0);
      cleanup.complete();
      await tester.pumpAndSettle();
      expect(calls, 1);
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    },
  );
  for (final english in [false, true]) {
    for (final narrow in [false, true]) {
      testWidgets(
        'consent and native mount ${english ? 'EN' : 'VI'} ${narrow ? '320/200' : '390/100'}',
        (tester) async {
          await tester.runAsync(loadFonts);
          final h = Harness();
          await h.open(
            tester,
            width: narrow ? 320 : 390,
            scale: narrow ? 2 : 1,
            english: english,
          );
          expect(find.byType(NavigationPage), findsOneWidget);
          expect(h.gps.calls, 0);
          expect(h.repo.creates, 0);
          expect(find.byType(Surface), findsNothing);
          await tester.scrollUntilVisible(
            find.byKey(const Key('navigation-start')),
            160,
            scrollable: find.byType(Scrollable).first,
          );
          expect(
            tester
                .widget<FilledButton>(find.byKey(const Key('navigation-start')))
                .onPressed,
            isNull,
          );
          final prefix =
              '${english ? 'en' : 'vi'}-${narrow ? '320-2x' : '390-1x'}';
          await capture(tester, '$prefix-consent');
          await h.start(tester);
          expect(h.gps.calls, 1);
          expect(h.repo.creates, 1);
          expect(h.native.starts, 1);
          expect(find.byType(Surface), findsOneWidget);
          expect(
            tester.getSize(find.byKey(const Key('navigation-stop'))).height,
            greaterThanOrEqualTo(48),
          );
          expect(find.byKey(const Key('open-station-maps')), findsOneWidget);
          expect(tester.takeException(), isNull);
          h.controller!.updateProgress(
            h.native,
            NavigationProgress(
              instruction: english
                  ? 'Turn right onto the road'
                  : 'Rẽ phải vào đường',
              distanceToNextTurn: 180,
              distanceRemaining: 1240,
              durationRemaining: 240,
              modifier: 'right',
            ),
          );
          await tester.pumpAndSettle();
          await capture(tester, '$prefix-guidance');
          h.controller!.updateProgress(
            h.native,
            const NavigationProgress(durationRemaining: 60.1),
          );
          await tester.pump();
          expect(find.text(english ? '2 min' : '2 phút'), findsOneWidget);
          h.controller!.arrived(h.native);
          h.controller!.finished(h.native);
          await tester.pumpAndSettle();
          expect(
            find.byKey(const Key('navigation-arrival-qr')),
            findsOneWidget,
          );
          expect(h.http.requests.where((r) => r.path == 'charges'), isEmpty);
          await tester.pumpWidget(const SizedBox());
          await tester.pump();
          expect(h.native.disposals, 1);
        },
      );
    }
  }
  testWidgets(
    'navigation guard rejects missing/query/stale target without GPS',
    (tester) async {
      final h = Harness();
      await h.open(tester);
      final router = h.container.read(routerProvider);
      router.go('/navigation');
      await tester.pumpAndSettle();
      expect(router.routeInformationProvider.value.uri.path, '/discover');
      router.go('/navigation?x=1', extra: h.target);
      await tester.pumpAndSettle();
      expect(router.routeInformationProvider.value.uri.path, '/discover');
      h.container.read(selectedDiscoveryStationProvider.notifier).clear();
      router.go('/navigation', extra: h.target);
      await tester.pumpAndSettle();
      expect(find.byType(NavigationPage), findsNothing);
      expect(h.gps.calls, 0);
    },
  );
  testWidgets(
    'vehicle change stops guidance and redirects without rebuilding shell routes',
    (tester) async {
      final h = Harness();
      await h.open(tester);
      await h.start(tester);
      await tester.runAsync(
        () => h.container
            .read(profileControllerProvider.notifier)
            .selectVehicle('10'),
      );
      await tester.pumpAndSettle();
      expect(
        h.container
            .read(routerProvider)
            .routeInformationProvider
            .value
            .uri
            .path,
        '/discover',
      );
      expect(find.byType(NavigationPage), findsNothing);
      expect(h.native.disposals, 1);
      expect(h.repo.deleted, hasLength(1));
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'background stops native; resume requires renewed consent and GPS',
    (tester) async {
      final h = Harness();
      await h.open(tester);
      await h.start(tester);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump();
      expect(h.native.disposals, 0);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      await tester.pumpAndSettle();
      expect(h.native.disposals, 1);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(find.byType(Surface), findsNothing);
      expect(h.repo.creates, 1);
      expect(
        tester
            .widget<CheckboxListTile>(
              find.byKey(const Key('navigation-consent')),
            )
            .value,
        false,
      );
      await tester.pumpWidget(const SizedBox());
      await tester.pump();
    },
  );
  testWidgets('logout stops native, removes target and redirects to login', (
    tester,
  ) async {
    final h = Harness();
    await h.open(tester);
    await h.start(tester);
    h.container.read(authControllerProvider.notifier).signOut();
    await tester.pumpAndSettle();
    expect(
      h.container.read(routerProvider).routeInformationProvider.value.uri.path,
      '/login',
    );
    expect(h.native.disposals, 1);
    expect(h.controller!.lease, isNull);
  });
}

// Keep the authorized map-startup read separate from navigation GPS/consent.
class _MapStartup extends MapLocationController {
  int calls = 0;
  @override
  Future<void> locate() async {
    calls++;
    state = const MapLocationState(position: MapLocation(10.8752, 106.8009));
  }
}
