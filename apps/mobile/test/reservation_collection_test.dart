import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/reservations/domain/reservation.dart';
import 'package:driver_app/features/reservations/presentation/reservation_screens.dart';
import 'driver_api_fixture.dart';
import 'phase1_refund_rfid_test.dart' as phase;
import 'reservation_widget_test.dart' show fixture, openBookingApp;

ResponseBody collectionPage(int page, List<String> ids, {int total = 21}) =>
    reply(200, {
      'items': [
        for (final id in ids) {'id': id},
      ],
      'total': total,
      'page': page,
      'page_size': 10,
    });

Future<void> reveal(WidgetTester tester, Finder control) async {
  await tester.scrollUntilVisible(
    control,
    200,
    scrollable: find.byType(Scrollable).first,
  );
  await Scrollable.ensureVisible(tester.element(control), alignment: .5);
  await tester.pumpAndSettle();
}

Future<void> expandDetails(WidgetTester tester) async {
  final expansion = find.byKey(const Key('reservation-additional-details'));
  await reveal(tester, expansion);
  await tester.tap(expansion);
  await tester.pumpAndSettle();
}

Finder collection(ReservationCollection kind) => find.byWidgetPredicate(
  (w) => w is ReservationCollectionSection && w.kind == kind,
);
Finder inCollection(ReservationCollection kind, Finder child) =>
    find.descendant(of: collection(kind), matching: child);

void expectNoPager() {
  for (final label in ['Previous', 'Next', 'Trang trước', 'Trang sau']) {
    expect(find.text(label), findsNothing);
  }
  expect(find.textContaining(RegExp(r'Page \d|Trang \d')), findsNothing);
}

void main() {
  for (final kind in ReservationCollection.values) {
    for (final language in AppLanguage.values) {
      testWidgets('append/retry retains rows independently: $kind $language', (
        tester,
      ) async {
        phase.layout(
          tester,
          language == AppLanguage.english ? 390 : 320,
          language == AppLanguage.english ? 1 : 2,
        );
        final base = fixture();
        var pending = Completer<ResponseBody>();
        final path = 'reservations/42/${kind.name}';
        final api = DriverApiFixture((r) async {
          if (r.path != path) return base.handler(r);
          final page = r.queryParameters['page'] as int;
          if (page == 1) return collectionPage(1, ['101']);
          if (page == 2) return pending.future;
          return collectionPage(3, ['103']);
        });
        await openBookingApp(tester, api, language);
        phase.container(tester).read(routerProvider).go('/bookings/42');
        await tester.pumpAndSettle();
        await expandDetails(tester);
        List<Object?> reads() => [
          for (final r in api.requests.where((r) => r.path == path))
            r.queryParameters['page'],
        ];
        final moreLabel = language == AppLanguage.english
            ? 'Load more'
            : 'Tải thêm';
        final retryLabel = language == AppLanguage.english
            ? 'Retry'
            : 'Thử lại';
        final more = inCollection(
          kind,
          find.widgetWithText(TextButton, moreLabel),
        );
        expect(reads(), [1]);
        expectNoPager();
        await reveal(tester, more);
        final append = tester.widget<TextButton>(more).onPressed!;
        append();
        append();
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 50));
        expect(reads(), [1, 2]);
        expect(
          inCollection(kind, find.textContaining('#101 ·')),
          findsOneWidget,
        );
        expect(
          inCollection(kind, find.byType(LinearProgressIndicator)),
          findsOneWidget,
        );
        expect(more, findsNothing);

        pending.complete(reply(503, {'error': 'unavailable'}));
        await tester.pumpAndSettle();
        expect(
          inCollection(kind, find.textContaining('#101 ·')),
          findsOneWidget,
        );
        final retry = inCollection(
          kind,
          find.widgetWithText(TextButton, retryLabel),
        );
        expect(retry, findsOneWidget);
        expect(reads(), [1, 2]);
        await reveal(tester, retry);
        pending = Completer<ResponseBody>();
        final retryAppend = tester.widget<TextButton>(retry).onPressed!;
        retryAppend();
        retryAppend();
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 50));
        expect(reads(), [1, 2, 2]);
        expect(
          inCollection(kind, find.textContaining('#101 ·')),
          findsOneWidget,
        );
        pending.complete(collectionPage(2, ['101', '102']));
        await tester.pumpAndSettle();
        expect(
          inCollection(kind, find.textContaining('#101 ·')),
          findsOneWidget,
        );
        expect(
          inCollection(kind, find.textContaining('#102 ·')),
          findsOneWidget,
        );
        expect(reads(), [1, 2, 2]);
        await reveal(tester, more);
        await tester.tap(more);
        await tester.pumpAndSettle();
        for (final id in ['101', '102', '103']) {
          expect(
            inCollection(kind, find.textContaining('#$id ·')),
            findsOneWidget,
          );
        }
        expect(more, findsNothing);
        expect(reads(), [1, 2, 2, 3]);
        for (final sibling in ReservationCollection.values.where(
          (k) => k != kind,
        )) {
          expect(
            api.requests
                .where((r) => r.path == 'reservations/42/${sibling.name}')
                .length,
            1,
          );
        }
        expectNoPager();
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      });
    }
  }

  for (final changeOwner in [false, true]) {
    testWidgets(
      'pending append isolated after ${changeOwner ? 'auth' : 'booking'} change',
      (tester) async {
        phase.layout(tester, 390, 1);
        final base = fixture();
        final pending = Completer<ResponseBody>();
        var newOwner = false;
        final api = DriverApiFixture((r) async {
          if (r.path == 'me' && newOwner) return reply(200, account(id: '8'));
          if (RegExp(r'^reservations/(42|43)/events$').hasMatch(r.path)) {
            final page = r.queryParameters['page'] as int;
            if (page == 2 && !newOwner) return pending.future;
            return collectionPage(1, [
              newOwner || r.path.contains('/43/') ? '201' : '101',
            ]);
          }
          if (r.path.startsWith('reservations/43/')) {
            return collectionPage(1, [], total: 0);
          }
          return base.handler(r);
        });
        await openBookingApp(tester, api, AppLanguage.english);
        final c = phase.container(tester);
        c.read(routerProvider).go('/bookings/42');
        await tester.pumpAndSettle();
        await expandDetails(tester);
        final more = inCollection(
          ReservationCollection.events,
          find.widgetWithText(TextButton, 'Load more'),
        );
        await reveal(tester, more);
        await tester.tap(more);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 50));
        expect(
          api.requests.where((r) => r.path == 'reservations/42/events').length,
          2,
        );
        if (changeOwner) {
          c.read(authControllerProvider.notifier).signOut();
          await tester.pumpAndSettle();
          newOwner = true;
          unawaited(
            c
                .read(authControllerProvider.notifier)
                .signIn('driver@example.test', 'fixture-password'),
          );
          await tester.pumpAndSettle();
        }
        final number = changeOwner ? '42' : '43';
        c.read(routerProvider).go('/bookings/$number');
        await tester.pumpAndSettle();
        expect(find.byType(ReservationCollectionSection), findsNothing);
        await expandDetails(tester);
        pending.complete(collectionPage(2, ['102']));
        await tester.pumpAndSettle();
        expect(find.textContaining('#101 ·'), findsNothing);
        expect(find.textContaining('#102 ·'), findsNothing);
        expect(find.textContaining('#201 ·'), findsOneWidget);
        expect(
          api.requests
              .lastWhere((r) => r.path == 'reservations/$number/events')
              .queryParameters['page'],
          1,
        );
        expectNoPager();
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      },
    );
  }
}
