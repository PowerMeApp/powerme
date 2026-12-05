import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/payments/application/charging_credit_controller.dart';
import 'package:driver_app/features/payments/domain/charging_credit.dart';
import 'package:driver_app/features/payments/presentation/charging_credit_screen.dart';
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show enterAccount;
import 'phase1_refund_rfid_test.dart' as phase;
import 'top_up_invoice_api_test.dart' as invoice;

Map<String, Object?> filterEntry(
  int id,
  String kind,
  int amount, {
  bool link = false,
}) => {
  'transaction_id': '$id',
  'transaction_type': kind,
  'amount_vnd': amount,
  'created_at': '2026-11-29T01:00:00Z',
  'top_up_id': link ? invoice.topUpId : null,
};
List<Map<String, Object?>> mixedFilterEntries() => [
  filterEntry(9, 'top_up', 200000, link: true),
  filterEntry(8, 'session_debit', -50000),
  filterEntry(7, 'refund', -40000, link: true),
  filterEntry(6, 'adjustment', 5000),
  filterEntry(5, 'adjustment', 0),
  filterEntry(4, 'adjustment', -3000),
  filterEntry(3, 'reservation_fee', -1000),
  filterEntry(2, 'refund', 900),
  filterEntry(1, 'session_debit', 0),
];
DriverApiFixture filterFixture({
  Map<int, List<Map<String, Object?>>>? pages,
  int total = 9,
  bool Function()? failSecondPage,
}) {
  var logins = 0;
  final rows = pages ?? {1: mixedFilterEntries()};
  return DriverApiFixture((request) async {
    switch (request.path) {
      case 'auth/login':
        logins++;
        return reply(200, tokens(accessA));
      case 'me':
        return reply(
          200,
          account(id: logins == 1 ? '7' : '8', withVehicle: false),
        );
      case 'stations':
      case 'sessions':
        return reply(200, {
          'items': [],
          'total': 0,
          'page': 1,
          'page_size': 20,
        });
      case 'credit':
        return reply(200, phase.credit());
      case 'credit/transactions':
        expect(request.queryParameters.keys.toSet(), {'page', 'page_size'});
        expect(request.queryParameters['page_size'], 20);
        final page = request.queryParameters['page'] as int;
        if (page == 2 && failSecondPage?.call() == true) {
          return reply(503, {'error': 'unavailable'});
        }
        return reply(200, {
          'items': rows[page] ?? [],
          'total': total,
          'page': page,
          'page_size': 20,
        });
      case invoice.detailPath:
        return reply(200, {
          ...invoice.topUpReceipt(),
          'invoice': invoice.invoiceChild(),
        });
      default:
        throw StateError('Unexpected credit filter fixture request');
    }
  });
}

List<LedgerEntry> domainRows() => [
  for (final raw in mixedFilterEntries())
    LedgerEntry(
      transactionId: raw['transaction_id'] as String,
      kind: switch (raw['transaction_type']) {
        'top_up' => LedgerKind.topUp,
        'session_debit' => LedgerKind.sessionDebit,
        'refund' => LedgerKind.refund,
        'adjustment' => LedgerKind.adjustment,
        _ => LedgerKind.reservationFee,
      },
      amountVnd: raw['amount_vnd'] as int,
      createdAt: DateTime.utc(2026, 11, 29),
      topUpId: raw['top_up_id'] as String?,
    ),
];
Future<void> openFilterCredit(
  WidgetTester tester,
  DriverApiFixture fixture, {
  AppLanguage language = AppLanguage.vietnamese,
  GlobalKey? boundaryKey,
}) async {
  await phase.signIn(tester, fixture, language, boundaryKey: boundaryKey);
  phase.container(tester).read(routerProvider).go('/credit');
  await tester.pumpAndSettle();
}

Finder chip(CreditLedgerFilter filter) =>
    find.byKey(Key('credit-filter-${filter.name}'));
List<String> paintedRowIds(WidgetTester tester) => tester
    .widgetList(
      find.byWidgetPredicate(
        (w) =>
            w.key is ValueKey<String> &&
            (w.key as ValueKey<String>).value.startsWith('credit-transaction-'),
      ),
    )
    .map(
      (w) => (w.key as ValueKey<String>).value.substring(
        'credit-transaction-'.length,
      ),
    )
    .toList();
Future<void> revealFilterTarget(WidgetTester tester, Finder finder) async {
  if (finder.evaluate().isEmpty) {
    final scrollable = find.byType(Scrollable).first;
    tester.state<ScrollableState>(scrollable).position.jumpTo(0);
    await tester.pumpAndSettle();
    if (finder.evaluate().isEmpty) {
      await tester.scrollUntilVisible(finder, 250, scrollable: scrollable);
    }
  }
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
}

Future<void> selectFilter(
  WidgetTester tester,
  CreditLedgerFilter filter,
) async {
  await phase.tap(tester, 'open-credit-filters');
  await revealFilterTarget(tester, chip(filter));
  await tester.tap(chip(filter));
  await tester.pumpAndSettle();
  await phase.tap(tester, 'history-filter-apply');
}

Future<void> expectProjectedRows(
  WidgetTester tester,
  CreditLedgerFilter filter,
  List<String> expected,
) async {
  final rows = phase
      .container(tester)
      .read(creditTransactionsControllerProvider)
      .items;
  expect(rows.forFilter(filter).map((row) => row.transactionId), expected);
  final seen = <String>{};
  for (final id in expected) {
    final card = find.byKey(ValueKey('credit-transaction-$id'));
    await revealFilterTarget(tester, card);
    expect(card, findsOneWidget);
    final mounted = paintedRowIds(tester);
    expect(mounted.every(expected.contains), isTrue);
    seen.addAll(mounted);
  }
  expect(seen.toList(), expected);
}

class _HistoryProfile extends ProfileController {
  @override
  ProfileState build() => const ProfileState(DriverProfile.empty);
}

class _HistoryCredit implements ChargingCreditRepository {
  @override
  CreditRead<ChargingCredit> summary(AuthScope scope) =>
      throw StateError('History must not read summary');
  @override
  CreditRead<CreditLedgerPage> transactions(AuthScope scope, int page) => (
    result: Future.value(
      CreditLedgerPage(items: domainRows(), page: 1, pageSize: 20, total: 9),
    ),
    cancel: () {},
  );
}

void main() {
  test(
    'domain projection preserves references, order and signed-kind boundaries without sums',
    () {
      final rows = domainRows();
      expect(identical(rows.forFilter(CreditLedgerFilter.all), rows), isTrue);
      expect(
        rows.forFilter(CreditLedgerFilter.topUps).map((r) => r.transactionId),
        ['9'],
      );
      final debits = rows.forFilter(CreditLedgerFilter.debits).toList();
      expect(debits.map((r) => r.transactionId), ['8', '7', '4', '3']);
      expect(identical(debits[0], rows[1]), isTrue);
      expect(rows.sessionDebits.map((r) => r.transactionId), ['8', '1']);
    },
  );
  testWidgets(
    'toggle only reprojects loaded rows without requests, reordered IDs or ledger replacement',
    (tester) async {
      phase.layout(tester, 390, 1);
      final fixture = filterFixture();
      await openFilterCredit(tester, fixture);
      final container = phase.container(tester);
      final rows = container.read(creditTransactionsControllerProvider);
      final requests = fixture.requests.length;
      await selectFilter(tester, CreditLedgerFilter.topUps);
      expect(paintedRowIds(tester), ['9']);
      await selectFilter(tester, CreditLedgerFilter.debits);
      await expectProjectedRows(tester, CreditLedgerFilter.debits, [
        '8',
        '7',
        '4',
        '3',
      ]);
      await selectFilter(tester, CreditLedgerFilter.all);
      await expectProjectedRows(tester, CreditLedgerFilter.all, [
        '9',
        '8',
        '7',
        '6',
        '5',
        '4',
        '3',
        '2',
        '1',
      ]);
      expect(
        identical(container.read(creditTransactionsControllerProvider), rows),
        isTrue,
      );
      expect(rows.items, hasLength(9));
      expect(fixture.requests.length, requests);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'filtered empty page is honest and manual Load more appends matching older top-up',
    (tester) async {
      phase.layout(tester, 390, 1);
      final fixture = filterFixture(
        total: 21,
        pages: {
          1: [for (var i = 50; i > 30; i--) filterEntry(i, 'adjustment', i)],
          2: [filterEntry(30, 'top_up', 200000, link: true)],
        },
      );
      await openFilterCredit(tester, fixture);
      await selectFilter(tester, CreditLedgerFilter.topUps);
      expect(
        find.text(
          'Chưa có giao dịch phù hợp trong các giao dịch đã tải. Tải thêm để xem giao dịch cũ hơn.',
        ),
        findsOneWidget,
      );
      expect(find.text('Chưa có giao dịch.'), findsNothing);
      expect(
        fixture.requests.where((r) => r.path == 'credit/transactions'),
        hasLength(1),
      );
      await phase.tap(tester, 'load-more-credit');
      expect(paintedRowIds(tester), ['30']);
      expect(
        phase.container(tester).read(creditLedgerFilterProvider),
        CreditLedgerFilter.topUps,
      );
      expect(
        phase
            .container(tester)
            .read(creditTransactionsControllerProvider)
            .items,
        hasLength(21),
      );
      expect(
        fixture.requests
            .where((r) => r.path == 'credit/transactions')
            .map((r) => r.queryParameters['page']),
        [1, 2],
      );
      expect(find.byKey(const Key('load-more-credit')), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'partial results and failed append retry retain filter and existing rows; refresh retains selection',
    (tester) async {
      phase.layout(tester, 390, 1);
      var fail = true;
      final fixture = filterFixture(
        total: 21,
        failSecondPage: () => fail,
        pages: {
          1: [
            filterEntry(50, 'session_debit', -50000),
            for (var i = 49; i > 30; i--) filterEntry(i, 'adjustment', i),
          ],
          2: [filterEntry(30, 'refund', -40000)],
        },
      );
      await openFilterCredit(tester, fixture);
      await selectFilter(tester, CreditLedgerFilter.debits);
      expect(find.byKey(const Key('credit-filter-partial')), findsOneWidget);
      await phase.tap(tester, 'load-more-credit');
      expect(paintedRowIds(tester), ['50']);
      expect(
        phase.container(tester).read(creditLedgerFilterProvider),
        CreditLedgerFilter.debits,
      );
      fail = false;
      await phase.tap(tester, 'retry-credit-ledger');
      expect(paintedRowIds(tester), ['50', '30']);
      expect(
        fixture.requests
            .where((r) => r.path == 'credit/transactions')
            .map((r) => r.queryParameters['page']),
        [1, 2, 2],
      );
      await phase.tap(tester, 'refresh-credit-ledger');
      expect(
        phase.container(tester).read(creditLedgerFilterProvider),
        CreditLedgerFilter.debits,
      );
      expect(paintedRowIds(tester), ['50']);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'detail Back and resume retain filter, loaded rows, scroll and invoice CTA',
    (tester) async {
      phase.layout(tester, 390, 1);
      final fixture = filterFixture();
      await openFilterCredit(tester, fixture);
      await selectFilter(tester, CreditLedgerFilter.topUps);
      final container = phase.container(tester);
      final controller = container.read(creditTransactionsControllerProvider);
      await phase.visible(tester, 'credit-transaction-9');
      final position = tester
          .state<ScrollableState>(find.byType(Scrollable).first)
          .position;
      final offset = position.pixels;
      final reads = fixture.requests
          .where((r) => r.path == 'credit/transactions')
          .length;
      await phase.tap(tester, 'credit-transaction-9');
      await tester.tap(find.text('Xem chi tiết nạp'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('open-invoice-pdf')), findsOneWidget);
      container.read(routerProvider).pop();
      await tester.pumpAndSettle();
      expect(
        container.read(creditLedgerFilterProvider),
        CreditLedgerFilter.topUps,
      );
      expect(paintedRowIds(tester), ['9']);
      expect(
        identical(
          container.read(creditTransactionsControllerProvider),
          controller,
        ),
        isTrue,
      );
      expect(position.pixels, closeTo(offset, 0.1));
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(
        container.read(creditLedgerFilterProvider),
        CreditLedgerFilter.topUps,
      );
      expect(
        fixture.requests.where((r) => r.path == 'credit/transactions'),
        hasLength(reads),
      );
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets('new auth owner gets All and a new ledger controller', (
    tester,
  ) async {
    phase.layout(tester, 390, 1);
    final fixture = filterFixture();
    await openFilterCredit(tester, fixture);
    final container = phase.container(tester);
    final old = container.read(creditTransactionsControllerProvider);
    await selectFilter(tester, CreditLedgerFilter.debits);
    container.read(authControllerProvider.notifier).signOut();
    await tester.pumpAndSettle();
    await enterAccount(tester);
    container.read(routerProvider).go('/credit');
    await tester.pumpAndSettle();
    expect(container.read(authScopeProvider).principalId, '8');
    expect(container.read(creditLedgerFilterProvider), CreditLedgerFilter.all);
    expect(
      identical(container.read(creditTransactionsControllerProvider), old),
      isFalse,
    );
    await expectProjectedRows(tester, CreditLedgerFilter.all, [
      '9',
      '8',
      '7',
      '6',
      '5',
      '4',
      '3',
      '2',
      '1',
    ]);
    expect(tester.takeException(), isNull);
  });
  testWidgets(
    'historyOnly keeps the original session-kind projection and has no filter',
    (tester) async {
      phase.layout(tester, 390, 1);
      final router = GoRouter(
        routes: [
          GoRoute(
            path: '/',
            builder: (_, _) => const ChargingCreditScreen(historyOnly: true),
          ),
        ],
      );
      addTearDown(router.dispose);
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authScopeProvider.overrideWithValue(invoice.invoiceScope),
            profileControllerProvider.overrideWith(_HistoryProfile.new),
            chargingCreditRepositoryProvider.overrideWithValue(
              _HistoryCredit(),
            ),
          ],
          child: MaterialApp.router(
            theme: powerMeTheme(),
            routerConfig: router,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byType(ChoiceChip), findsNothing);
      expect(find.text('Thanh toán phiên sạc'), findsNWidgets(2));
      expect(find.text('Nạp tín dụng'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );
  for (final language in AppLanguage.values) {
    for (final (width, scale) in [(390.0, 1.0), (320.0, 2.0)]) {
      testWidgets(
        'localized filters have 48dp targets and single selected semantics ${language.name} $width/$scale',
        (tester) async {
          phase.layout(tester, width, scale);
          final semantics = tester.ensureSemantics();
          try {
            final fixture = filterFixture();
            await openFilterCredit(tester, fixture, language: language);
            for (final selected in CreditLedgerFilter.values) {
              await selectFilter(tester, selected);
              await phase.tap(tester, 'open-credit-filters');
              for (final filter in CreditLedgerFilter.values) {
                await revealFilterTarget(tester, chip(filter));
                expect(
                  tester.getSize(chip(filter)).height,
                  greaterThanOrEqualTo(48),
                );
                expect(
                  tester.getSize(chip(filter)).width,
                  greaterThanOrEqualTo(48),
                );
                expect(
                  tester
                      .getSemantics(chip(filter))
                      .flagsCollection
                      .isInMutuallyExclusiveGroup,
                  isTrue,
                );
                expect(
                  tester
                      .getSemantics(chip(filter))
                      .flagsCollection
                      .isSelected
                      .toBoolOrNull(),
                  filter == selected,
                );
              }
              expect(find.byIcon(Icons.check_rounded), findsOneWidget);
              await phase.tap(tester, 'history-filter-apply');
            }
            await phase.tap(tester, 'open-credit-filters');
            expect(
              find.text(
                language == AppLanguage.english ? 'Top-ups' : 'Nạp tiền',
              ),
              findsOneWidget,
            );
            expect(tester.takeException(), isNull);
          } finally {
            semantics.dispose();
          }
        },
      );
    }
  }
}
