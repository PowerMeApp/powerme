import 'package:driver_app/core/widgets/flow_page.dart';
import 'dart:async';
import 'dart:io';
import 'package:driver_app/app/composition/api_app.dart';
import 'package:driver_app/core/api/api_config.dart';
import 'driver_api_widget_test.dart' show enterAccount;
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:driver_app/features/stations/application/connector_lookup_controller.dart';
import 'support/phase3_fixture.dart' show tariffFixture;
import 'scanner_platform_fake.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/stations/domain/map_location.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/reservations/application/reservation_controller.dart';
import 'package:driver_app/features/reservations/domain/reservation.dart';
import 'package:driver_app/features/reservations/presentation/reservation_screens.dart';
import 'driver_api_fixture.dart';
import 'driver_discovery_fixture.dart' as stations;
import 'reservation_api_test.dart' show previewJson, created;
import 'reservation_test.dart' show bookingJson;
import 'phase1_refund_rfid_test.dart' as phase;
import '../tool/capture_phase2_test.dart' show capture;

Map<String, dynamic> detail({String status = 'active'}) => {
  ...bookingJson(status: status),
  'expires_at': DateTime.now()
      .toUtc()
      .add(const Duration(minutes: 6))
      .toIso8601String(),
  'vehicle': {'id': '9', 'brand': 'VinFast', 'model_name': 'VF 8'},
  'site': {
    'id': '31',
    'name': 'PowerMe Đông Hòa',
    'address': 'Đường dài kiểm tra nội dung',
  },
  'connector': {'id': stations.bestConnector, 'number': 1, 'type': 'ccs2'},
  'display_code': 'TRU-12',
  'history_complete': true,
};
DriverApiFixture fixture({
  bool eligible = true,
  bool emptySecondCollection = false,
  bool emptyStations = false,
  String? previewError,
}) {
  bool posted = false;
  return DriverApiFixture((r) async {
    if (r.path == 'auth/login') return reply(200, tokens(accessA));
    if (r.path == 'me') return reply(200, account(id: '7'));
    if (r.path == 'stations') {
      if (emptyStations) return reply(200, stations.page([]));
      return reply(
        200,
        stations.page([
          stations.station(
            '31',
            'PowerMe Đông Hòa · Trạm sạc tên dài để kiểm tra xuống dòng',
          ),
        ], pageSize: int.parse('${r.queryParameters['page_size']}')),
      );
    }
    if (r.path == 'credit') return reply(200, phase.credit());
    if (r.path == 'reservations/preview') {
      if (previewError != null) {
        return previewError == 'invalid_response'
            ? reply(200, {
                for (final key in [
                  'eta_seconds',
                  'buffer_minutes',
                  'hold_minutes',
                  'eligible',
                ])
                  key: previewJson(eligible: eligible)[key],
              })
            : reply(503, {'error': previewError});
      }
      return reply(200, previewJson(eligible: eligible));
    }
    if (r.path == 'reservations' && r.method == 'POST') {
      posted = true;
      return reply(201, created());
    }
    if (r.path == 'reservations') {
      return reply(200, {
        'items': posted ? [bookingJson()] : [],
        'total': posted ? 1 : 0,
        'page': r.queryParameters['page'],
        'page_size': r.queryParameters['page_size'],
      });
    }
    if (r.path == 'reservations/42') return reply(200, detail());
    if (r.path == 'reservations/43') {
      return reply(200, {...detail(), 'reservation_no': 43});
    }
    if (r.path == 'reservations/42/cancel') {
      return reply(409, {'error': 'cancel_unconfirmed'});
    }
    if (emptySecondCollection && r.path == 'reservations/42/events') {
      final second = '${r.queryParameters['page']}' == '2';
      return reply(200, {
        'items': second
            ? []
            : [
                {
                  'id': '1',
                  'event_type': 'created',
                  'created_at': '2026-12-04T03:00:00Z',
                },
              ],
        'total': second ? 0 : 11,
        'page': second ? 2 : 1,
        'page_size': 10,
      });
    }
    if (r.path.startsWith('reservations/42/')) {
      return reply(200, {'items': [], 'total': 0, 'page': 1, 'page_size': 10});
    }
    if (r.path == 'sessions') return emptyActiveSessions(r);
    if (r.path.startsWith('connectors/by-code/')) {
      return reply(200, {
        'connector_id': r.path.contains('OTHER')
            ? '99'
            : stations.bestConnector,
        'display_code': r.path.contains('OTHER') ? 'OTHER' : 'TRU-12',
        'connector_no': 1,
        'site_name': 'PowerMe',
        'tariff': tariffFixture(),
        'status': 'Preparing',
        'is_online': true,
        'reported_issue': false,
      });
    }
    throw StateError('Unexpected ${r.method} ${r.path}');
  });
}

class Location implements MapLocationRepository {
  @override
  Future<MapLocation> current() async => const MapLocation(10, 106);
}

Future<void> fonts(WidgetTester tester) async {
  const directory = String.fromEnvironment('POWERME_PREVIEW_FONTS');
  if (directory.isEmpty) return;
  await tester.runAsync(() async {
    for (final family in ['Roboto', 'Ahem']) {
      final loader = FontLoader(family);
      for (final weight in ['regular', 'medium', 'bold']) {
        loader.addFont(
          File(
            '$directory/roboto-$weight.ttf',
          ).readAsBytes().then(ByteData.sublistView),
        );
      }
      await loader.load();
    }
    await (FontLoader('MaterialIcons')..addFont(
          File(
            '$directory/materialicons-regular.otf',
          ).readAsBytes().then(ByteData.sublistView),
        ))
        .load();
  });
}

void main() {
  testWidgets(
    'booked QR mismatch is actionable; exit allows normal other gun and next QR journey',
    (tester) async {
      final previous = MobileScannerPlatform.instance;
      MobileScannerPlatform.instance = ScannerPlatformFake();
      addTearDown(() => MobileScannerPlatform.instance = previous);
      phase.layout(tester, 390, 1);
      final api = fixture();
      await openBookingApp(tester, api, AppLanguage.english);
      final c = phase.container(tester),
          router = phase.container(tester).read(routerProvider);
      final booking = Reservation(
        number: '42',
        status: ReservationStatus.fulfilled,
        expiresAt: DateTime.now(),
        heldVnd: 0,
        feeVnd: 0,
        vehicleId: '9',
        connectorId: stations.bestConnector,
        displayCode: 'TRU-12',
        connectorNo: 1,
      );
      router.go('/scan', extra: booking);
      await tester.pumpAndSettle();
      expect(c.read(reservationQrGuardProvider), same(booking));
      unawaited(c.read(connectorLookupProvider.notifier).resolve('OTHER/1'));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('This booking requires its original vehicle'),
        findsOneWidget,
      );
      expect(api.requests.any((r) => r.path.contains('OTHER')), false);
      router.go('/discover');
      await tester.pumpAndSettle();
      expect(c.read(reservationQrGuardProvider), isNull);
      router.go('/scan');
      await tester.pumpAndSettle();
      unawaited(c.read(connectorLookupProvider.notifier).resolve('OTHER/1'));
      await tester.pumpAndSettle();
      expect(c.read(connectorLookupProvider).connector?.id, '99');
      router.go('/discover');
      await tester.pumpAndSettle();
      router.go('/scan');
      await tester.pumpAndSettle();
      expect(c.read(reservationQrGuardProvider), isNull);
      unawaited(c.read(connectorLookupProvider.notifier).resolve('TRU-12/1'));
      await tester.pumpAndSettle();
      expect(
        c.read(connectorLookupProvider).connector?.id,
        stations.bestConnector,
      );
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    },
  );
  testWidgets('empty later collection page retains Previous and filters', (
    tester,
  ) async {
    phase.layout(tester, 320, 2);
    final api = fixture(emptySecondCollection: true);
    await openBookingApp(tester, api, AppLanguage.english);
    phase.container(tester).read(routerProvider).go('/bookings/42');
    await tester.pumpAndSettle();
    final section = find.byKey(
      const ValueKey(('booking-section', ReservationCollection.events)),
    );
    await tester.scrollUntilVisible(
      section,
      250,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(section);
    await tester.tap(section);
    await tester.pumpAndSettle();
    final next = find.text('Next');
    await tester.scrollUntilVisible(
      next,
      250,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await Scrollable.ensureVisible(tester.element(next), alignment: .5);
    await tester.pumpAndSettle();
    await tester.tap(next.hitTestable());
    await tester.pumpAndSettle();
    final previous = find.widgetWithText(TextButton, 'Previous');
    await tester.scrollUntilVisible(
      previous,
      250,
      scrollable: find.byType(Scrollable).first,
    );
    expect(tester.widget<TextButton>(previous).onPressed, isNotNull);
    expect(find.text('Page 2 / 0 records'), findsOneWidget);
    await Scrollable.ensureVisible(tester.element(previous), alignment: .5);
    await tester.pumpAndSettle();
    await tester.tap(previous.hitTestable());
    await tester.pumpAndSettle();
    expect(
      api.requests
          .lastWhere((r) => r.path == 'reservations/42/events')
          .queryParameters['page'],
      1,
    );
    expect(tester.takeException(), isNull);
  });
  const output = String.fromEnvironment('POWERME_T238_CAPTURE');
  for (final language in AppLanguage.values) {
    for (final profile in [(390.0, 1.0), (320.0, 2.0)]) {
      testWidgets(
        'booking screens ${language.name} ${profile.$1}/${profile.$2}',
        (tester) async {
          phase.layout(tester, profile.$1, profile.$2);
          await fonts(tester);
          final api = fixture();
          final boundary = GlobalKey();
          await tester.pumpWidget(
            RepaintBoundary(
              key: boundary,
              child: ApiApp(
                config: ApiConfig.parse(
                  'https://fixture.invalid/api/driver/v1',
                ),
                httpAdapter: api,
                locationRepository: Location(),
              ),
            ),
          );
          await tester.pumpAndSettle();
          await enterAccount(tester);
          phase
              .container(tester)
              .read(profileControllerProvider.notifier)
              .selectLanguage(language);
          await tester.pumpAndSettle();
          final c = phase.container(tester);
          final router = c.read(routerProvider);
          Future<void> snap(String name) async {
            if (output.isNotEmpty) {
              await capture(
                tester,
                boundary,
                '$output/${language.name}-${profile.$1.toInt()}-$name.png',
              );
            }
          }

          expect(
            find.byKey(const Key('station-fullscreen-map')),
            findsOneWidget,
          );
          expect(find.byKey(const Key('station-map-results')), findsNothing);
          await snap('map');
          await phase.tap(tester, 'station-filter-all');
          await phase.tap(tester, 'open-discovery-origin');
          await phase.tap(tester, 'discovery-use-location');
          router.go('/suggestions');
          await tester.pumpAndSettle();
          await phase.tap(tester, 'submit-smart-search');
          await phase.tap(tester, 'suggestion-result-31');
          final book = find.byKey(
            ValueKey(('book-connector', stations.bestConnector)),
          );
          await tester.scrollUntilVisible(
            book,
            200,
            scrollable: find.byType(Scrollable).first,
          );
          await tester.ensureVisible(book);
          await tester.pumpAndSettle();
          await tester.tap(book);
          await tester.pumpAndSettle();
          expect(find.byType(ReservationConfirmScreen), findsOneWidget);
          await snap('confirm-top');
          await tester.scrollUntilVisible(
            find.textContaining(
              language == AppLanguage.english
                  ? 'Free in the first'
                  : 'Miễn phí trong',
            ),
            200,
            scrollable: find.byType(Scrollable).first,
          );
          await snap('confirm-terms');
          final confirm = find.byKey(const Key('reservation-confirm'));

          await tester.scrollUntilVisible(
            confirm,
            200,
            scrollable: find.byType(Scrollable).first,
          );
          await tester.ensureVisible(confirm);
          await tester.pumpAndSettle();
          expect(
            find.textContaining(
              language == AppLanguage.english
                  ? 'After 60 seconds'
                  : 'Sau 60 giây',
            ),
            findsOneWidget,
          );
          expect(tester.getSize(confirm).height, greaterThanOrEqualTo(48));
          expect(tester.widget<FilledButton>(confirm).onPressed, isNotNull);
          await snap('confirm-action');
          await tester.tap(confirm);
          await tester.pumpAndSettle();
          expect(find.byType(ReservationDetailScreen), findsOneWidget);
          await tester.scrollUntilVisible(
            find.byKey(const Key('reservation-pin')),
            200,
            scrollable: find.byType(Scrollable).first,
          );
          expect(find.text('001234'), findsOneWidget);
          await snap('active');
          await phase.visible(tester, 'reservation-cancel');
          final detailPage = tester.widget<FlowPage>(
            find.byWidgetPredicate(
              (w) => w is FlowPage && w.title.endsWith('#42'),
            ),
          );
          final actions = detailPage.children
              .map((w) => (w as Padding).child?.key)
              .toList();
          expect(actions, contains(const Key('reservation-directions')));
          expect(actions, contains(const Key('reservation-cancel')));
          expect(
            actions.indexOf(const Key('reservation-directions')),
            lessThan(actions.indexOf(const Key('reservation-cancel'))),
          );
          await phase.tap(tester, 'reservation-cancel');
          expect(find.byType(AlertDialog), findsOneWidget);
          expect(
            find.textContaining(
              language == AppLanguage.english
                  ? 'Scroll to read more'
                  : 'Cuộn để đọc đầy đủ',
            ),
            findsOneWidget,
          );
          expect(
            find.textContaining(
              language == AppLanguage.english
                  ? 'Exact fees are not available'
                  : 'Mức phí cụ thể không có',
            ),
            findsOneWidget,
          );
          await snap('cancel');
          final dialogScroll = find
              .descendant(
                of: find.byType(AlertDialog),
                matching: find.byType(Scrollable),
              )
              .first;
          await tester.drag(dialogScroll, const Offset(0, -700));
          await tester.pumpAndSettle();
          expect(
            find.textContaining(
              language == AppLanguage.english
                  ? 'return while waiting'
                  : 'quay lại.',
            ),
            findsOneWidget,
          );
          await snap('cancel-scrolled');
          await phase.tap(tester, 'reservation-cancel-confirm');
          expect(c.read(reservationControllerProvider).cancelPending, true);
          await tester.scrollUntilVisible(
            find.byKey(const Key('reservation-pin')),
            -250,
            scrollable: find.byType(Scrollable).first,
          );
          expect(find.text('001234'), findsOneWidget);
          await snap('pending-pin');
          await tester.scrollUntilVisible(
            find.byKey(const Key('reservation-cancel')),
            250,
            scrollable: find.byType(Scrollable).first,
          );
          await tester.ensureVisible(
            find.byKey(const Key('reservation-cancel')),
          );
          await tester.pumpAndSettle();
          expect(
            tester
                .widget<OutlinedButton>(
                  find.byKey(const Key('reservation-cancel')),
                )
                .onPressed,
            isNull,
          );
          await tester.scrollUntilVisible(
            find.textContaining(
              language == AppLanguage.english
                  ? 'awaiting server confirmation'
                  : 'đang chờ máy chủ xác nhận',
            ),
            -200,
            scrollable: find.byType(Scrollable).first,
          );
          await tester.pumpAndSettle();
          expect(
            find.textContaining(
              language == AppLanguage.english
                  ? 'awaiting server confirmation'
                  : 'đang chờ máy chủ xác nhận',
            ),
            findsOneWidget,
          );
          await snap('cancel-pending');
          router.go('/bookings/43');
          await tester.pumpAndSettle();
          await tester.scrollUntilVisible(
            find.byKey(const Key('reservation-cancel')),
            250,
            scrollable: find.byType(Scrollable).first,
          );
          expect(
            tester
                .widget<OutlinedButton>(
                  find.byKey(const Key('reservation-cancel')),
                )
                .onPressed,
            isNotNull,
          );
          expect(
            find.textContaining(
              language == AppLanguage.english
                  ? 'awaiting server confirmation'
                  : 'đang chờ máy chủ xác nhận',
            ),
            findsNothing,
          );
          router.go('/bookings');
          await tester.pumpAndSettle();
          expect(
            find.descendant(
              of: find.byKey(const ValueKey('booking-42')),
              matching: find.text(copyPending(language)),
            ),
            findsOneWidget,
          );
          await snap('list');
          await phase.tap(tester, 'reservation-filters');
          await snap('filters');
          Navigator.of(tester.element(find.byType(AlertDialog))).pop();
          await tester.pumpAndSettle();
          router.go('/bookings/42');
          await tester.pumpAndSettle();
          final section = find.byKey(
            const ValueKey(('booking-section', ReservationCollection.events)),
          );
          await tester.scrollUntilVisible(
            section,
            200,
            scrollable: find.byType(Scrollable).first,
          );
          await tester.ensureVisible(section);
          await tester.pumpAndSettle();
          await tester.tap(section);
          await tester.pumpAndSettle();
          await tester.drag(
            find.byType(Scrollable).first,
            const Offset(0, -350),
          );
          await tester.pumpAndSettle();
          expect(
            find.textContaining(
              language == AppLanguage.english ? '/ 0 records' : '/ 0 bản ghi',
            ),
            findsNothing,
          );
          expect(find.byType(DropdownButtonFormField<String>), findsWidgets);
          await snap('detail-timeline');
          expect(tester.takeException(), isNull);
          await tester.pumpWidget(const SizedBox.shrink());
          await tester.pump();
        },
      );
    }
  }
}

String copyPending(AppLanguage language) => language == AppLanguage.english
    ? 'Awaiting cancellation'
    : 'Đang chờ xác nhận hủy';

Future<void> openBookingApp(
  WidgetTester tester,
  DriverApiFixture api,
  AppLanguage language, {
  MapLocationRepository? location,
  GlobalKey? boundary,
}) async {
  await tester.pumpWidget(
    RepaintBoundary(
      key: boundary,
      child: ApiApp(
        config: ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        httpAdapter: api,
        locationRepository: location ?? Location(),
      ),
    ),
  );
  await tester.pumpAndSettle();
  await enterAccount(tester);
  phase
      .container(tester)
      .read(profileControllerProvider.notifier)
      .selectLanguage(language);
  await tester.pumpAndSettle();
}
