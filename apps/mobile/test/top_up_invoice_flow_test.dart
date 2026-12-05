import 'dart:async';
import 'package:dio/dio.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/payments/application/charging_credit_controller.dart';
import 'package:driver_app/features/payments/application/top_up_detail_controller.dart';
import 'package:driver_app/features/payments/data/api_credit_top_up_repository.dart';
import 'package:driver_app/features/payments/domain/credit_top_up.dart';
import 'package:driver_app/features/payments/domain/top_up_detail.dart';
import 'package:driver_app/features/payments/presentation/top_up_detail_screen.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'phase1_refund_rfid_test.dart' as phase;
import 'top_up_invoice_api_test.dart' as api;

class _Repository implements TopUpDetailRepository {
  final links = <Completer<InvoiceLink>>[];
  int cancelled = 0;
  int reads = 0;
  @override
  TopUpRead<TopUpDetail> read(scope, id) {
    reads++;
    return (
      result: Future.value(
        TopUpDetail(
          decodeCreditTopUp(api.topUpReceipt()),
          const TopUpInvoice(TopUpInvoiceStatus.issued, fileAvailable: true),
        ),
      ),
      cancel: () {},
    );
  }

  @override
  TopUpRead<InvoiceLink> invoiceLink(scope, id) {
    final result = Completer<InvoiceLink>();
    links.add(result);
    return (result: result.future, cancel: () => cancelled++);
  }
}

InvoiceLink _link() => api.invoicePolicy.decode(api.invoiceLinkJson());
Future<void> _flush() async {
  await Future<void>.delayed(Duration.zero);
}

DriverApiFixture invoiceFlowFixture({
  Future<ResponseBody> Function(RequestOptions)? detail,
  Future<ResponseBody> Function(RequestOptions)? link,
  Object? invoice,
  bool includeInvoice = true,
  String status = 'credited',
}) => DriverApiFixture(
  (r) async => switch (r.path) {
    'auth/login' => reply(200, tokens(accessA)),
    'me' => reply(200, account(id: '7', withVehicle: false)),
    'stations' || 'sessions' => reply(200, {
      'items': [],
      'total': 0,
      'page': 1,
      'page_size': 20,
    }),
    'credit' => reply(200, phase.credit()),
    'credit/transactions' => reply(200, {
      'items': [
        for (var i = 0; i < 2; i++)
          {
            'transaction_id':
                '${99 - (r.queryParameters['page'] as int) * 2 - i}',
            'transaction_type': 'top_up',
            'amount_vnd': 200000,
            'created_at': '2026-11-29T01:00:00Z',
            'top_up_id': i == 0 ? api.topUpId : null,
          },
      ],
      'total': 21,
      'page': r.queryParameters['page'],
      'page_size': 20,
    }),
    'billing/top-ups/1' => reply(404, {'error': 'not_found'}),
    api.detailPath =>
      detail != null
          ? detail(r)
          : reply(200, {
              ...api.topUpReceipt(status: status),
              if (includeInvoice) 'invoice': invoice,
            }),
    '${api.detailPath}/invoice-link' =>
      link != null ? link(r) : reply(200, api.invoiceLinkJson()),
    _ => throw StateError('Unexpected invoice fixture request'),
  },
);

void main() {
  test(
    'duplicate clicks serialize through link and launch; each later click mints again',
    () async {
      final repo = _Repository();
      final launches = <Completer<bool>>[];
      final c = TopUpDetailController(
        repository: repo,
        target: (scope: api.invoiceScope, id: api.topUpId),
        isOwned: () => true,
        openPdf: (link) {
          final result = Completer<bool>();
          launches.add(result);
          return result.future;
        },
      );
      addTearDown(c.dispose);
      c.setVisible(true);
      await _flush();
      final first = c.openInvoice();
      await c.openInvoice();
      expect(repo.links, hasLength(1));
      repo.links[0].complete(_link());
      await _flush();
      await c.openInvoice();
      expect(repo.links, hasLength(1));
      launches[0].complete(true);
      await first;
      final second = c.openInvoice();
      expect(repo.links, hasLength(2));
      repo.links[1].complete(_link());
      await _flush();
      launches[1].complete(false);
      await second;
      expect(c.invoiceIssue, InvoiceOpenIssue.launchFailed);
    },
  );
  test(
    'background/resume before cancelled link completes cannot launch or clobber newer attempt',
    () async {
      final repo = _Repository();
      var launches = 0;
      final c = TopUpDetailController(
        repository: repo,
        target: (scope: api.invoiceScope, id: api.topUpId),
        isOwned: () => true,
        openPdf: (_) async {
          launches++;
          return true;
        },
      );
      addTearDown(c.dispose);
      c.setVisible(true);
      await _flush();
      final old = c.openInvoice();
      c.setVisible(false);
      expect(repo.cancelled, 1);
      expect(c.opening, isFalse);
      c.setVisible(true);
      await _flush();
      expect(repo.reads, 2);
      expect(repo.links, hasLength(1));
      final current = c.openInvoice();
      expect(repo.links, hasLength(2));
      repo.links[0].complete(_link());
      await old;
      expect(launches, 0);
      expect(c.opening, isTrue);
      repo.links[1].complete(_link());
      await current;
      expect(launches, 1);
      expect(c.opening, isFalse);
    },
  );
  for (final invalidation in ['scope', 'route', 'dispose']) {
    test('late link after $invalidation never opens', () async {
      final repo = _Repository();
      var owned = true;
      var visible = true;
      var launches = 0;
      final c = TopUpDetailController(
        repository: repo,
        target: (scope: api.invoiceScope, id: api.topUpId),
        isOwned: () => owned,
        openPdf: (_) async {
          launches++;
          return true;
        },
      );
      c.sourceVisible = () => visible;
      c.setVisible(true);
      await _flush();
      final pending = c.openInvoice();
      if (invalidation == 'scope') owned = false;
      if (invalidation == 'route') visible = false;
      if (invalidation == 'dispose') c.dispose();
      repo.links.single.complete(_link());
      await pending;
      expect(launches, 0);
      if (invalidation != 'dispose') c.dispose();
    });
  }
  test(
    'background while native launch pending retains serialization until launch returns',
    () async {
      final repo = _Repository();
      final launch = Completer<bool>();
      final c = TopUpDetailController(
        repository: repo,
        target: (scope: api.invoiceScope, id: api.topUpId),
        isOwned: () => true,
        openPdf: (_) => launch.future,
      );
      addTearDown(c.dispose);
      c.setVisible(true);
      await _flush();
      final click = c.openInvoice();
      repo.links.single.complete(_link());
      await _flush();
      c.setVisible(false);
      c.setVisible(true);
      await c.openInvoice();
      expect(repo.links, hasLength(1));
      expect(c.opening, isTrue);
      launch.complete(true);
      await click;
      expect(c.opening, isFalse);
      expect(c.invoiceIssue, isNull);
    },
  );
  testWidgets(
    'ledger append, detail Back and scroll retain loaded pages; detail never starts checkout',
    (tester) async {
      phase.layout(tester, 390, 1);
      final fixture = invoiceFlowFixture(invoice: api.invoiceChild());
      await phase.signIn(tester, fixture, AppLanguage.vietnamese);
      final container = phase.container(tester);
      final router = container.read(routerProvider);
      router.go('/credit');
      await tester.pumpAndSettle();
      await phase.tap(tester, 'load-more-credit');
      final ledger = container.read(creditTransactionsControllerProvider);
      expect(ledger.items, hasLength(4));
      final pagesBefore = fixture.requests
          .where((r) => r.path == 'credit/transactions')
          .length;
      final buttons = find.byKey(
        Key(
          'credit-transaction-${ledger.items.where((entry) => entry.topUpId != null).last.transactionId}',
        ),
      );
      await phase.visible(
        tester,
        'credit-transaction-${ledger.items.where((entry) => entry.topUpId != null).last.transactionId}',
      );
      await tester.ensureVisible(buttons);
      await tester.pumpAndSettle();
      final position = tester
          .state<ScrollableState>(find.byType(Scrollable).first)
          .position;
      final offset = position.pixels;
      expect(offset, greaterThan(0));
      await tester.tap(buttons);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Xem chi tiết nạp'));
      await tester.pumpAndSettle();
      expect(find.byType(TopUpDetailScreen), findsOneWidget);
      expect(find.text('Đã ghi nhận tín dụng'), findsOneWidget);
      router.pop();
      await tester.pumpAndSettle();
      expect(
        identical(container.read(creditTransactionsControllerProvider), ledger),
        isTrue,
      );
      expect(ledger.items, hasLength(4));
      expect(position.pixels, closeTo(offset, 0.1));
      expect(
        fixture.requests.where((r) => r.path == 'credit/transactions').length,
        pagesBefore,
      );
      expect(
        fixture.requests.where((r) => r.method == 'POST').map((r) => r.path),
        ['auth/login'],
      );
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'Back while link pending cancels without dispose notification or late launch',
    (tester) async {
      phase.layout(tester, 390, 1);
      final pending = Completer<ResponseBody>();
      var launches = 0;
      const channel = MethodChannel('powerme/invoice_pdf');
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (_) async {
        launches++;
        return true;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      await phase.signIn(
        tester,
        invoiceFlowFixture(
          invoice: api.invoiceChild(),
          link: (_) => pending.future,
        ),
        AppLanguage.vietnamese,
      );
      final router = phase.container(tester).read(routerProvider);
      router.go('/credit');
      await tester.pumpAndSettle();
      router.push('/credit/top-ups/${api.topUpId}');
      await tester.pumpAndSettle();
      await phase.tap(tester, 'open-invoice-pdf');
      router.pop();
      await tester.pumpAndSettle();
      pending.complete(reply(200, api.invoiceLinkJson()));
      await tester.pumpAndSettle();
      expect(launches, 0);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'two overlaid same-ID detail pages have distinct route owners and safe Back',
    (tester) async {
      phase.layout(tester, 390, 1);
      var launches = 0;
      const channel = MethodChannel('powerme/invoice_pdf');
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (_) async {
        launches++;
        return true;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final fixture = invoiceFlowFixture(invoice: api.invoiceChild());
      await phase.signIn(tester, fixture, AppLanguage.vietnamese);
      final router = phase.container(tester).read(routerProvider);
      router.go('/credit');
      await tester.pumpAndSettle();
      router.push('/credit/top-ups/${api.topUpId}');
      await tester.pumpAndSettle();
      router.push('/credit/top-ups/${api.topUpId}');
      await tester.pumpAndSettle();
      expect(
        find.byType(TopUpDetailScreen, skipOffstage: false),
        findsNWidgets(2),
      );
      await phase.tap(tester, 'open-invoice-pdf');
      expect(launches, 1);
      router.pop();
      await tester.pumpAndSettle();
      await phase.tap(tester, 'open-invoice-pdf');
      expect(launches, 2);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'background resume before late link completes refreshes GET and never auto-opens',
    (tester) async {
      phase.layout(tester, 390, 1);
      final pending = <Completer<ResponseBody>>[];
      var launches = 0;
      const channel = MethodChannel('powerme/invoice_pdf');
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (_) async {
        launches++;
        return true;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final fixture = invoiceFlowFixture(
        invoice: api.invoiceChild(),
        link: (_) {
          final result = Completer<ResponseBody>();
          pending.add(result);
          return result.future;
        },
      );
      await phase.signIn(tester, fixture, AppLanguage.vietnamese);
      final router = phase.container(tester).read(routerProvider);
      router.go('/credit/top-ups/${api.topUpId}');
      await tester.pumpAndSettle();
      await phase.tap(tester, 'open-invoice-pdf');
      expect(pending, hasLength(1));
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(
        fixture.requests.where((r) => r.path == api.detailPath),
        hasLength(2),
      );
      expect(pending, hasLength(1));
      expect(launches, 0);
      await phase.tap(tester, 'open-invoice-pdf');
      expect(pending, hasLength(2));
      pending[0].complete(reply(200, api.invoiceLinkJson()));
      await tester.pumpAndSettle();
      expect(launches, 0);
      pending[1].complete(reply(200, api.invoiceLinkJson()));
      await tester.pumpAndSettle();
      expect(launches, 1);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(pending, hasLength(2));
      expect(launches, 1);
      expect(
        fixture.requests.where((r) => r.path == api.detailPath),
        hasLength(3),
      );
      expect(tester.takeException(), isNull);
    },
  );

  for (final language in AppLanguage.values) {
    for (final (width, scale) in [(390.0, 1.0), (320.0, 2.0)]) {
      testWidgets(
        'read-only invoice VI/EN layout ${language.name} $width/$scale',
        (tester) async {
          phase.layout(tester, width, scale);
          await phase.signIn(
            tester,
            invoiceFlowFixture(invoice: api.invoiceChild(), status: 'pending'),
            language,
          );
          final router = phase.container(tester).read(routerProvider);
          router.go('/credit/top-ups/${api.topUpId}');
          await tester.pumpAndSettle();
          expect(
            find.text(
              language == AppLanguage.english
                  ? 'Awaiting payment confirmation'
                  : 'Đang chờ xác nhận thanh toán',
            ),
            findsOneWidget,
          );
          await phase.visible(tester, 'open-invoice-pdf');
          expect(
            tester.getSize(find.byKey(const Key('open-invoice-pdf'))).height,
            greaterThanOrEqualTo(48),
          );
          await phase.visible(tester, 'refresh-top-up-detail');
          expect(
            tester
                .getSize(find.byKey(const Key('refresh-top-up-detail')))
                .height,
            greaterThanOrEqualTo(48),
          );
          expect(tester.takeException(), isNull);
        },
      );
    }
  }
  for (final (invoice, visible) in [
    (api.invoiceChild(), true),
    (api.invoiceChild(file: false), false),
    (api.invoiceChild(status: 'requested'), false),
    (api.invoiceChild(status: 'failed'), false),
    (api.invoiceChild(status: 'needs_review'), false),
    (api.invoiceChild(status: 'future'), false),
    (null, false),
    (true, false),
  ]) {
    testWidgets('UI button gate only issued and file_available: $invoice', (
      tester,
    ) async {
      phase.layout(tester, 390, 1);
      await phase.signIn(
        tester,
        invoiceFlowFixture(invoice: invoice),
        AppLanguage.vietnamese,
      );
      phase
          .container(tester)
          .read(routerProvider)
          .go('/credit/top-ups/${api.topUpId}');
      await tester.pumpAndSettle();
      expect(find.text('Đã ghi nhận tín dụng'), findsOneWidget);
      expect(
        find.byKey(const Key('open-invoice-pdf')),
        visible ? findsOneWidget : findsNothing,
      );
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets(
    'private route rejects invalid IDs/queries and logout drops pending link',
    (tester) async {
      phase.layout(tester, 390, 1);
      final pending = Completer<ResponseBody>();
      final fixture = invoiceFlowFixture(
        invoice: api.invoiceChild(),
        link: (_) => pending.future,
      );
      await phase.signIn(tester, fixture, AppLanguage.vietnamese);
      final container = phase.container(tester);
      final router = container.read(routerProvider);
      for (final suffix in [
        '0',
        '01',
        '9223372036854775808',
        '${api.topUpId}?t=forbidden',
        '1%2F2',
        '..%2F1',
      ]) {
        router.go('/credit/top-ups/$suffix');
        await tester.pumpAndSettle();
        expect(find.byType(TopUpDetailScreen), findsNothing, reason: suffix);
      }
      router.go('/credit/top-ups/%31');
      await tester.pumpAndSettle();
      expect(find.byType(TopUpDetailScreen), findsOneWidget);
      expect(
        find.text('Không tìm thấy giao dịch nạp của bạn.'),
        findsOneWidget,
      );
      final normalized = fixture.requests.singleWhere(
        (r) => r.path == 'billing/top-ups/1',
      );
      expect(normalized.method, 'GET');
      expect(normalized.headers['Authorization'], 'Bearer $accessA');
      router.go('/credit/top-ups/${api.topUpId}');
      await tester.pumpAndSettle();
      await phase.tap(tester, 'open-invoice-pdf');
      container.read(authControllerProvider.notifier).signOut();
      await tester.pumpAndSettle();
      pending.complete(reply(200, api.invoiceLinkJson()));
      await tester.pumpAndSettle();
      expect(router.routeInformationProvider.value.uri.path, '/login');
      expect(tester.takeException(), isNull);
    },
  );
}
