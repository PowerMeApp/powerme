import 'dart:io';
import 'dart:async';
import 'dart:ui' as ui;
import 'package:flutter/material.dart' hide ConnectionState;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/profile/presentation/vehicle_visuals.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/charging/presentation/charge_stop_widgets.dart';

ChargeProgress progress(SettlementState settlement) => ChargeProgress(
  status: SessionState.closed,
  settlement: settlement,
  connection: ConnectionState.online,
  quality: DataQuality.observed,
  updatedAt: DateTime.utc(2026),
  limitValue: null,
  consumedWh: 1000,
  meterStopWh: 2000,
  energyWh: 1000,
  estimatedCostVnd: null,
  billingReviewRequired: false,
);
void main() {
  testWidgets(
    'photo waits neutrally, changes URL without old car, null/error fall back',
    (tester) async {
      final previousClient = debugNetworkImageHttpClientProvider;
      final client = _PendingClient();
      debugNetworkImageHttpClientProvider = () => client;
      addTearDown(() {
        debugNetworkImageHttpClientProvider = previousClient;
        PaintingBinding.instance.imageCache.clear();
      });
      Future<void> mount(String? url) async {
        await tester.pumpWidget(
          MaterialApp(
            home: VehiclePhoto(
              copy: const AppCopy(AppLanguage.english),
              imageUrl: url,
            ),
          ),
        );
        await tester.pump();
      }

      await mount('https://image.invalid/a.png');
      expect(find.byKey(const Key('vehicle-photo-loading')), findsOneWidget);
      expect(find.byType(RawImage), findsNothing);
      await mount('https://image.invalid/b.png');
      expect(
        find.byKey(const ValueKey('https://image.invalid/a.png')),
        findsNothing,
      );
      expect(
        find.byKey(const ValueKey('https://image.invalid/b.png')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('vehicle-photo-loading')), findsOneWidget);
      final networkImage = tester.widget<Image>(
        find.byKey(const ValueKey('https://image.invalid/b.png')),
      );
      final decoded = Container(key: const Key('decoded-vehicle-frame'));
      final context = tester.element(find.byType(VehiclePhoto));
      expect(
        networkImage.frameBuilder!(context, decoded, 0, false),
        same(decoded),
      );
      expect(networkImage.gaplessPlayback, isFalse);
      for (final request in client.requests) {
        request.response.completeError(const SocketException('offline'));
      }
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('vehicle-photo-loading')), findsNothing);
      expect(find.text('Illustration'), findsOneWidget);
      await mount(null);
      await tester.pumpAndSettle();
      expect(find.text('Illustration'), findsOneWidget);
      debugNetworkImageHttpClientProvider = previousClient;
    },
  );
  for (final language in AppLanguage.values) {
    for (final width in [320.0, 390.0]) {
      for (final scale in [1.0, 2.0]) {
        testWidgets('stop UI ${language.name} $width $scale', (tester) async {
          tester.view.physicalSize = Size(width, 844);
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          const fontPath = String.fromEnvironment('UI_REVIEW_FONT');
          if (fontPath.isNotEmpty) {
            await tester.runAsync(() async {
              final font = FontLoader('Roboto')
                ..addFont(
                  File(fontPath).readAsBytes().then(ByteData.sublistView),
                );
              await font.load();
              final icons = FontLoader('MaterialIcons')
                ..addFont(
                  File(
                    '${File(fontPath).parent.path}/materialicons-regular.otf',
                  ).readAsBytes().then(ByteData.sublistView),
                );
              await icons.load();
            });
          }
          final copy = AppCopy(language);
          final key = GlobalKey();
          Future<void> mount(SettlementState state) async {
            await tester.pumpWidget(
              MaterialApp(
                theme: powerMeTheme(),
                home: MediaQuery(
                  data: MediaQueryData(
                    size: Size(width, 844),
                    textScaler: TextScaler.linear(scale),
                  ),
                  child: RepaintBoundary(
                    key: key,
                    child: Scaffold(
                      body: SingleChildScrollView(
                        child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            children: [
                              VehicleHeading(
                                copy.text('Xe của tôi', 'My vehicles'),
                              ),
                              const SizedBox(height: 16),
                              chargeStopMilestones(null, progress(state), copy),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            );
            await tester.pumpAndSettle();
          }

          await mount(SettlementState.pending);
          expect(
            find.text(copy.text('Đã kết thúc phiên', 'Session ended')),
            findsOneWidget,
          );
          expect(
            find.text(copy.text('Đã quyết toán', 'Settlement posted')),
            findsNothing,
          );
          await mount(SettlementState.posted);
          expect(
            find.text(copy.text('Đã quyết toán', 'Settlement posted')),
            findsOneWidget,
          );
          const output = String.fromEnvironment('UI_REVIEW_CAPTURE');
          Future<void> capture(String state) async {
            expect(tester.takeException(), isNull);
            if (output.isEmpty) return;
            await tester.runAsync(() async {
              final boundary =
                  key.currentContext!.findRenderObject()!
                      as RenderRepaintBoundary;
              final image = await boundary.toImage();
              final bytes = await image.toByteData(
                format: ui.ImageByteFormat.png,
              );
              final file = File(
                '$output/${language.name}-${width.toInt()}-$scale-$state.png',
              );
              await file.parent.create(recursive: true);
              await file.writeAsBytes(bytes!.buffer.asUint8List());
              image.dispose();
            });
          }

          await capture('compact');
          await tester.tap(find.byType(ExpansionTile));
          await tester.pumpAndSettle();
          expect(find.text(copy.text('Đã kết thúc', 'Ended')), findsOneWidget);
          expect(
            find.text(copy.text('Gửi yêu cầu dừng', 'Send stop request')),
            findsNothing,
          );
          await capture('details');
        });
      }
    }
  }
}

class _PendingClient extends Fake implements HttpClient {
  final requests = <_PendingRequest>[];
  @override
  Future<HttpClientRequest> getUrl(Uri url) async {
    final r = _PendingRequest();
    requests.add(r);
    return r;
  }
}

class _PendingRequest extends Fake implements HttpClientRequest {
  final response = Completer<HttpClientResponse>();
  @override
  final headers = _Headers();
  @override
  Future<HttpClientResponse> close() => response.future;
}

class _Headers extends Fake implements HttpHeaders {
  @override
  void add(String name, Object value, {bool preserveHeaderCase = false}) {}
}
