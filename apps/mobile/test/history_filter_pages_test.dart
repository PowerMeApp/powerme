import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/widgets/history_filter_page.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/payments/application/charging_credit_controller.dart';
import 'package:driver_app/features/payments/domain/charging_credit.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'credit_ledger_filter_test.dart' as ledger;
import 'phase1_refund_rfid_test.dart' as phase;
import 't146_session_widget_test.dart' as sessions;
import 't146_session_fixture.dart';
import 't230_render_test.dart' show capture;
import '../tool/capture_t146_sessions_test.dart' show loadFonts;
import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show enterAccount;

Future<void> open(WidgetTester tester, String key) async {
  await ledger.revealFilterTarget(tester, find.byKey(Key(key)));
  await tester.tap(find.byKey(Key(key)));
  await tester.pumpAndSettle();
}

Future<void> month(WidgetTester tester, int m) async {
  final field = find
      .byWidgetPredicate((w) => w is DropdownButtonFormField<int>)
      .first;
  await tester.ensureVisible(field);
  await tester.tap(field);
  await tester.pumpAndSettle();
  await tester.tap(
    find.text('Tháng $m').evaluate().isNotEmpty
        ? find.text('Tháng $m').last
        : find.text('Month $m').last,
  );
  await tester.pumpAndSettle();
}

Future<void> back(WidgetTester tester) async {
  await tester.tap(
    find.byType(BackButton).evaluate().isNotEmpty
        ? find.byType(BackButton)
        : find.byIcon(Icons.arrow_back_rounded),
  );
  await tester.pumpAndSettle();
}

int reads(DriverApiFixture api, String path) =>
    api.requests.where((r) => r.path == path).length;

void main() {
  testWidgets(
    'credit draft, reset, Back and Apply All preserve loaded controller and scroll',
    (tester) async {
      phase.layout(tester, 390, 1);
      final api = ledger.filterFixture();
      await ledger.openFilterCredit(tester, api);
      final c = phase.container(tester);
      final controller = c.read(creditTransactionsControllerProvider);
      await open(tester, 'open-credit-filters');
      await tester.tap(ledger.chip(CreditLedgerFilter.refunds));
      await tester.pumpAndSettle();
      await month(tester, 11);
      expect(c.read(creditLedgerFilterProvider), CreditLedgerFilter.all);
      expect(c.read(creditHistoryMonthProvider), isNull);
      await open(tester, 'history-filter-reset');
      expect(c.read(creditHistoryMonthProvider), isNull);
      await back(tester);
      expect(c.read(creditLedgerFilterProvider), CreditLedgerFilter.all);
      expect(reads(api, 'credit/transactions'), 1);
      await open(tester, 'open-credit-filters');
      await tester.tap(ledger.chip(CreditLedgerFilter.refunds));
      await tester.pumpAndSettle();
      await month(tester, 11);
      await open(tester, 'history-filter-apply');
      expect(c.read(creditLedgerFilterProvider), CreditLedgerFilter.refunds);
      expect(c.read(creditHistoryMonthProvider)!.month, 11);
      await open(tester, 'open-credit-filters');
      final offset = 70.0;
      await back(tester);
      final position = tester
          .state<ScrollableState>(find.byType(Scrollable).first)
          .position;
      position.jumpTo(offset.clamp(0, position.maxScrollExtent));
      await tester.pumpAndSettle();
      // Capture the heading callback without scrolling the list before opening.
      final button = tester.widget<IconButton>(
        find.byKey(const Key('open-credit-filters')),
      );
      final savedOffset = position.pixels;
      button.onPressed!();
      await tester.pumpAndSettle();
      await back(tester);
      expect(
        tester
            .state<ScrollableState>(find.byType(Scrollable).first)
            .position
            .pixels,
        closeTo(savedOffset, .1),
      );
      await open(tester, 'open-credit-filters');
      await open(tester, 'history-filter-reset');
      expect(c.read(creditLedgerFilterProvider), CreditLedgerFilter.refunds);
      await open(tester, 'history-filter-apply');
      expect(c.read(creditLedgerFilterProvider), CreditLedgerFilter.all);
      expect(c.read(creditHistoryMonthProvider), isNull);
      expect(c.read(creditTransactionsControllerProvider), same(controller));
      expect(reads(api, 'credit/transactions'), 1);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'credit draft closes on owner change and stale Apply is rejected',
    (tester) async {
      phase.layout(tester, 390, 1);
      await ledger.openFilterCredit(tester, ledger.filterFixture());
      final c = phase.container(tester);
      await open(tester, 'open-credit-filters');
      await tester.tap(ledger.chip(CreditLedgerFilter.adjustments));
      await tester.pumpAndSettle();
      final stale = tester
          .widget<HistoryFilterPage>(find.byType(HistoryFilterPage))
          .onApply;
      c.read(authControllerProvider.notifier).signOut();
      await tester.pumpAndSettle();
      await enterAccount(tester);
      c.read(routerProvider).go('/credit');
      await tester.pumpAndSettle();
      stale();
      await tester.pumpAndSettle();
      expect(find.byType(HistoryFilterPage), findsNothing);
      expect(c.read(creditLedgerFilterProvider), CreditLedgerFilter.all);
      expect(c.read(creditHistoryMonthProvider), isNull);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'session Back restores nonzero scroll; new filter resets; owner clears site draft and stale Apply',
    (tester) async {
      phase.layout(tester, 390, 1);
      var owner = '7';
      final api = sessions.fixtureWith(
        (r) async => r.path == 'me'
            ? reply(200, account(id: owner))
            : reply(
                200,
                ownedPageJson(
                  owner == '7'
                      ? [
                          for (var i = 1; i <= 20; i++)
                            ownedSessionJson(id: '$i'),
                        ]
                      : [],
                ),
              ),
        overrideMe: true,
      );
      await sessions.login(tester, api);
      final c = sessions.container(tester);
      c.read(routerProvider).go('/history');
      await tester.pumpAndSettle();
      final callback = tester
          .widget<IconButton>(find.byKey(const Key('open-history-filters')))
          .onPressed!;
      tester
          .state<ScrollableState>(find.byType(Scrollable).first)
          .position
          .jumpTo(500);
      await tester.pumpAndSettle();
      callback();
      await tester.pumpAndSettle();
      await back(tester);
      expect(
        tester
            .state<ScrollableState>(find.byType(Scrollable).first)
            .position
            .pixels,
        closeTo(500, .1),
      );
      expect(reads(api, 'sessions'), 1);
      callback();
      await tester.pumpAndSettle();
      await month(tester, 12);
      await open(tester, 'history-filter-apply');
      expect(
        tester
            .state<ScrollableState>(find.byType(Scrollable).first)
            .position
            .pixels,
        0,
      );
      await open(tester, 'open-history-filters');
      final stale = tester
          .widget<HistoryFilterPage>(find.byType(HistoryFilterPage))
          .onApply;
      c.read(authControllerProvider.notifier).signOut();
      await tester.pumpAndSettle();
      owner = '8';
      await enterAccount(tester);
      c.read(routerProvider).go('/history');
      await tester.pumpAndSettle();
      final count = reads(api, 'sessions');
      stale();
      await tester.pumpAndSettle();
      expect(reads(api, 'sessions'), count);
      expect(find.byType(HistoryFilterPage), findsNothing);
      await open(tester, 'open-history-filters');
      expect(find.text('Trạm PowerMe'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  for (final fixed in [false, true]) {
    testWidgets(
      'session draft Back/reset/Apply exact server scope fixed=$fixed',
      (tester) async {
        phase.layout(tester, 390, 1);
        final api = sessions.fixtureWith(
          (r) async => reply(200, ownedPageJson([ownedSessionJson()])),
        );
        await sessions.login(tester, api);
        final c = sessions.container(tester);
        c
            .read(routerProvider)
            .go(fixed ? '/history?site_id=4&vehicle_id=9' : '/history');
        await tester.pumpAndSettle();
        final initial = reads(api, 'sessions');
        await open(tester, 'open-history-filters');
        if (fixed) {
          expect(find.textContaining('Trạm cố định:'), findsOneWidget);
          expect(find.textContaining('Xe cố định:'), findsOneWidget);
          expect(
            find.byWidgetPredicate((w) => w is DropdownButtonFormField<String>),
            findsNothing,
          );
        }
        await month(tester, 12);
        await open(tester, 'history-filter-reset');
        expect(reads(api, 'sessions'), initial);
        await back(tester);
        expect(reads(api, 'sessions'), initial);
        await open(tester, 'open-history-filters');
        await month(tester, 12);
        await open(tester, 'history-filter-apply');
        final query = api.requests
            .lastWhere((r) => r.path == 'sessions')
            .queryParameters;
        expect(query['from'], matches(r'^\d{4}-11-30T17:00:00'));
        expect(query['to'], matches(r'^\d{4}-12-31T17:00:00'));
        expect(query['page'], 1);
        expect(query['site_id'], fixed ? '4' : null);
        expect(query['vehicle_id'], fixed ? '9' : null);
        expect(reads(api, 'sessions'), initial + 1);
        expect(
          tester
              .state<ScrollableState>(find.byType(Scrollable).first)
              .position
              .pixels,
          0,
        );
        expect(find.byKey(const Key('session-filter-summary')), findsOneWidget);
        await open(tester, 'open-history-filters');
        await open(tester, 'history-filter-reset');
        await open(tester, 'history-filter-apply');
        final resetQuery = api.requests
            .lastWhere((r) => r.path == 'sessions')
            .queryParameters;
        expect(resetQuery.containsKey('from'), isFalse);
        expect(resetQuery['site_id'], fixed ? '4' : null);
        expect(resetQuery['vehicle_id'], fixed ? '9' : null);
        expect(tester.takeException(), isNull);
      },
    );
  }

  for (final fail in [false, true]) {
    for (final credit in [false, true]) {
      testWidgets(
        'filter reachable on ${credit ? "credit" : "sessions"} empty/error=$fail',
        (tester) async {
          phase.layout(tester, 390, 1);
          final api = sessions.fixtureWith(
            (r) async => r.path == 'credit'
                ? reply(200, phase.credit())
                : fail
                ? reply(503, {'error': 'unavailable'})
                : reply(200, ownedPageJson([])),
          );
          await sessions.login(tester, api);
          sessions
              .container(tester)
              .read(routerProvider)
              .go(credit ? '/credit' : '/history');
          await tester.pumpAndSettle();
          await open(
            tester,
            credit ? 'open-credit-filters' : 'open-history-filters',
          );
          expect(find.byType(HistoryFilterPage), findsOneWidget);
          final count = api.requests.length;
          await open(tester, 'history-filter-reset');
          await back(tester);
          expect(api.requests.length, count);
          expect(tester.takeException(), isNull);
        },
      );
    }
  }

  for (final language in AppLanguage.values) {
    for (final profile in [(390.0, 1.0), (320.0, 2.0)]) {
      testWidgets(
        'actual filter pages ${language.name} $profile safe areas keyboard and controls',
        (tester) async {
          phase.layout(tester, profile.$1, profile.$2);
          tester.view.padding = const FakeViewPadding(top: 24, bottom: 24);
          addTearDown(tester.view.resetPadding);
          if (const String.fromEnvironment(
            'POWERME_PREVIEW_FONTS',
          ).isNotEmpty) {
            await tester.runAsync(loadFonts);
          }
          final boundary = GlobalKey();
          final api = sessions.fixtureWith(
            (r) async => r.path == 'credit'
                ? reply(200, phase.credit())
                : r.path == 'credit/transactions'
                ? reply(200, {
                    'items': ledger.mixedFilterEntries(),
                    'total': 21,
                    'page': 1,
                    'page_size': 20,
                  })
                : reply(200, ownedPageJson([ownedSessionJson()])),
          );
          await sessions.login(tester, api, boundaryKey: boundary);
          sessions.localize(sessions.container(tester), language);
          for (final credit in [false, true]) {
            sessions
                .container(tester)
                .read(routerProvider)
                .go(credit ? '/credit' : '/history');
            await tester.pumpAndSettle();
            await open(
              tester,
              credit ? 'open-credit-filters' : 'open-history-filters',
            );
            await capture(
              tester,
              boundary,
              '${credit ? "credit" : "sessions"}-filter-${language.name}-${profile.$1.toInt()}',
            );
            for (final key in [
              'history-filter-reset',
              'history-filter-apply',
            ]) {
              expect(
                tester.getSize(find.byKey(Key(key))).height,
                greaterThanOrEqualTo(48),
              );
            }
            tester.view.viewInsets = const FakeViewPadding(bottom: 240);
            await tester.pumpAndSettle();
            expect(tester.takeException(), isNull);
            tester.view.resetViewInsets();
            await month(tester, 11);
            if (credit) {
              await ledger.revealFilterTarget(
                tester,
                ledger.chip(CreditLedgerFilter.refunds),
              );
              await tester.tap(ledger.chip(CreditLedgerFilter.refunds));
              await tester.pumpAndSettle();
            }
            await open(tester, 'history-filter-apply');
            await capture(
              tester,
              boundary,
              '${credit ? "credit" : "sessions"}-list-${language.name}-${profile.$1.toInt()}',
            );
            expect(
              find.byKey(
                Key(
                  credit ? 'credit-filter-summary' : 'session-filter-summary',
                ),
              ),
              findsOneWidget,
            );
            expect(tester.takeException(), isNull);
          }
        },
      );
    }
  }
}
