import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/widgets/history_filter_page.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/reservations/application/reservation_controller.dart';
import 'package:driver_app/features/reservations/domain/reservation.dart';
import 'driver_api_fixture.dart';
import 'reservation_widget_test.dart' show fixture, openBookingApp;
import 'phase1_refund_rfid_test.dart' as phase;

void main() {
  for (final language in AppLanguage.values) {
    for (final profile in [(390.0, 1.0), (320.0, 2.0)]) {
      testWidgets(
        'booking filter draft/back/reset/apply ${language.name} $profile',
        (tester) async {
          phase.layout(tester, profile.$1, profile.$2);
          final api = fixture();
          await openBookingApp(tester, api, language);
          final c = phase.container(tester);
          c.read(routerProvider).go('/bookings');
          await tester.pumpAndSettle();
          const initial = ReservationFilter(
            status: 'active',
            vehicleId: '99',
            siteId: '777',
            dateFrom: '2026-12-01',
            dateTo: '2026-12-10',
          );
          unawaited(
            c.read(reservationListProvider.notifier).load(filter: initial),
          );
          await tester.pumpAndSettle();
          int reads() => api.requests
              .where(
                (r) =>
                    r.path == 'reservations' &&
                    r.method == 'GET' &&
                    !(r.queryParameters.length == 3 &&
                        r.queryParameters['status'] == 'active'),
              )
              .length;
          final before = reads();
          Future<void> open() async {
            await tester.tap(find.byKey(const Key('reservation-filters')));
            await tester.pumpAndSettle();
            expect(find.byType(HistoryFilterPage), findsOneWidget);
            expect(find.byType(AlertDialog), findsNothing);
          }

          await open();
          // Unavailable selections remain visible and survive an unchanged Apply.
          expect(
            find.byKey(
              const ValueKey<(String, String, String?)>((
                'reservation-filter',
                'site',
                '777',
              )),
            ),
            findsOneWidget,
          );
          expect(
            find.byKey(
              const ValueKey<(String, String, String?)>((
                'reservation-filter',
                'vehicle',
                '99',
              )),
            ),
            findsOneWidget,
          );

          final choices = tester.widgetList<DropdownButtonFormField<String>>(
            find.byType(DropdownButtonFormField<String>),
          );
          expect(choices.map((field) => field.initialValue), [
            'active',
            '99',
            '777',
          ]);
          await tester.tap(find.byKey(const Key('history-filter-apply')));
          await tester.pumpAndSettle();
          final query = api.requests
              .lastWhere(
                (r) =>
                    r.path == 'reservations' &&
                    r.queryParameters['site_id'] == '777',
              )
              .queryParameters;
          expect(query, containsPair('status', 'active'));
          expect(query, containsPair('vehicle_id', '99'));
          expect(query, containsPair('site_id', '777'));
          expect(query, containsPair('date_from', '2026-12-01'));
          expect(query, containsPair('date_to', '2026-12-10'));
          expect(query, containsPair('page', 1));
          expect(reads(), before + 1);
          await open();
          await tester.tap(find.byKey(const Key('history-filter-reset')));
          await tester.pumpAndSettle();
          expect(reads(), before + 1);
          expect(c.read(reservationListProvider).filter.status, 'active');
          expect(c.read(reservationListProvider).filter.siteId, '777');
          await tester.binding.handlePopRoute();
          await tester.pumpAndSettle();
          expect(find.byType(HistoryFilterPage), findsNothing);
          expect(c.read(reservationListProvider).filter.status, 'active');
          expect(c.read(reservationListProvider).filter.siteId, '777');
          await open();
          expect(
            find.byKey(
              const ValueKey<(String, String, String?)>((
                'reservation-filter',
                'status',
                'active',
              )),
            ),
            findsOneWidget,
          );
          await tester.tap(find.byKey(const Key('history-filter-reset')));
          await tester.pumpAndSettle();

          await tester.tap(find.byKey(const Key('history-filter-apply')));
          await tester.pumpAndSettle();
          final reset = api.requests
              .lastWhere(
                (r) =>
                    r.path == 'reservations' &&
                    r.queryParameters['status'] == null,
              )
              .queryParameters;
          for (final key in [
            'status',
            'site_id',
            'vehicle_id',
            'date_from',
            'date_to',
          ]) {
            expect(reset.containsKey(key), false);
          }
          expect(reads(), before + 2);
          expect(tester.takeException(), isNull);
          await tester.pumpWidget(const SizedBox.shrink());
          await tester.pump();
        },
      );
    }
  }

  testWidgets(
    'invalid dates stay in draft; owner change rejects captured Apply',
    (tester) async {
      phase.layout(tester, 390, 1);
      final api = fixture();
      await openBookingApp(tester, api, AppLanguage.english);
      final c = phase.container(tester);
      c.read(routerProvider).go('/bookings');
      await tester.pumpAndSettle();
      unawaited(
        c
            .read(reservationListProvider.notifier)
            .load(
              filter: const ReservationFilter(
                dateFrom: '2026-12-10',
                dateTo: '2026-12-01',
              ),
            ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('reservation-filters')));
      await tester.pumpAndSettle();
      final count = api.requests.where((r) => r.path == 'reservations').length;
      await tester.tap(find.byKey(const Key('history-filter-apply')));
      await tester.pumpAndSettle();
      expect(find.byType(HistoryFilterPage), findsOneWidget);
      expect(
        find.text('End date must be on or after start date.'),
        findsOneWidget,
      );
      expect(api.requests.where((r) => r.path == 'reservations').length, count);
      final staleApply = tester
          .widget<HistoryFilterPage>(find.byType(HistoryFilterPage))
          .onApply;
      await tester.tap(find.byKey(const Key('history-filter-reset')));
      await tester.pumpAndSettle();
      c.read(authControllerProvider.notifier).signOut();
      staleApply();
      await tester.pumpAndSettle();
      expect(api.requests.where((r) => r.path == 'reservations').length, count);
      expect(find.byType(HistoryFilterPage), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    },
  );

  testWidgets(
    'one lazy detail expansion loads all unfiltered collections; paging is independent',
    (tester) async {
      phase.layout(tester, 320, 2);
      final api = fixture(emptySecondCollection: true);
      await openBookingApp(tester, api, AppLanguage.english);
      final c = phase.container(tester);
      c.read(routerProvider).go('/bookings');
      await tester.pumpAndSettle();
      unawaited(
        c
            .read(reservationListProvider.notifier)
            .load(
              filter: const ReservationFilter(
                status: 'voided',
                dateFrom: '2026-12-01',
              ),
            ),
      );
      c.read(routerProvider).go('/bookings/42');
      await tester.pumpAndSettle();
      final paths = [
        for (final kind in ReservationCollection.values)
          'reservations/42/${kind.name}',
      ];
      expect(api.requests.where((r) => paths.contains(r.path)), isEmpty);
      final expansion = find.byKey(const Key('reservation-additional-details'));
      await tester.scrollUntilVisible(
        expansion,
        250,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.ensureVisible(expansion);
      await tester.tap(expansion);
      await tester.pumpAndSettle();
      expect(find.byType(ExpansionTile), findsOneWidget);
      expect(find.byType(DropdownButtonFormField<String>), findsNothing);
      final children = api.requests
          .where((r) => paths.contains(r.path))
          .toList();
      expect(children.length, 4);
      for (final r in children) {
        expect(r.queryParameters, {'page': 1, 'page_size': 10});
      }
      for (final title in [
        'Status timeline',
        'Fee transactions',
        'Linked sessions',
        'Connectors on this charger',
      ]) {
        expect(find.text(title), findsOneWidget);
      }
      final next = find.text('Load more');
      await tester.scrollUntilVisible(
        next,
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await Scrollable.ensureVisible(tester.element(next), alignment: .5);
      await tester.pumpAndSettle();
      await tester.tap(next.hitTestable());
      await tester.pumpAndSettle();
      expect(
        api.requests.lastWhere((r) => r.path == paths.first).queryParameters,
        {'page': 2, 'page_size': 10},
      );
      for (final path in paths.skip(1)) {
        expect(api.requests.where((r) => r.path == path).length, 1);
      }
      expect(find.textContaining('#1 ·'), findsOneWidget);
      expect(find.text('Load more'), findsNothing);
      expect(find.text('Previous'), findsNothing);
      expect(find.text('Next'), findsNothing);
      expect(find.textContaining('Page '), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    },
  );

  testWidgets('failed fee collection retries without refetching siblings', (
    tester,
  ) async {
    phase.layout(tester, 390, 1);
    final base = fixture();
    var fees = 0;
    final api = DriverApiFixture((r) async {
      if (r.path == 'reservations/42/transactions' && ++fees == 1) {
        return reply(503, {'error': 'unavailable'});
      }
      return base.handler(r);
    });
    await openBookingApp(tester, api, AppLanguage.english);
    phase.container(tester).read(routerProvider).go('/bookings/42');
    await tester.pumpAndSettle();
    final expansion = find.byKey(const Key('reservation-additional-details'));
    await tester.scrollUntilVisible(
      expansion,
      250,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(expansion);
    await tester.tap(expansion);
    await tester.pumpAndSettle();
    expect(find.text('Related data is unavailable.'), findsOneWidget);
    final retry = find.text('Retry');
    await tester.scrollUntilVisible(
      retry,
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await Scrollable.ensureVisible(tester.element(retry), alignment: .5);
    await tester.pumpAndSettle();
    await tester.tap(retry.hitTestable());
    await tester.pumpAndSettle();
    expect(fees, 2);
    expect(
      api.requests.where((r) => r.path == 'reservations/42/events').length,
      1,
    );
    expect(find.text('Related data is unavailable.'), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });
}
