import 'dart:async';
import 'package:dio/dio.dart';
import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/core/api/driver_api_exception.dart';
import 'package:driver_app/core/api/driver_api_session.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/payments/data/api_charging_credit_repository.dart';
import 'package:driver_app/features/payments/data/api_top_up_detail_repository.dart';
import 'package:driver_app/features/payments/data/invoice_pdf_launcher.dart';
import 'package:driver_app/features/payments/domain/top_up_detail.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';

const topUpId = '9007199254740994';
const detailPath = 'billing/top-ups/$topUpId';
final invoiceConfig = ApiConfig.parse('https://fixture.invalid/api/driver/v1');
final invoicePolicy = InvoiceLinkPolicy(invoiceConfig, allowTunnelHttp: false);
final invoiceScope = AuthScope(principalId: '7', generation: 1);
final invoiceToken = 'eyJ2IjoxfQ.${'a' * 43}';
String invoiceUrl({String origin = 'https://fixture.invalid'}) =>
    '$origin$invoiceFilePath?t=$invoiceToken';
Map<String, Object?> invoiceChild({
  String status = 'issued',
  bool file = true,
}) => {
  'status': status,
  'invoice_no': null,
  'issued_at': null,
  'file_available': file,
};
Map<String, Object?> topUpReceipt({
  String id = topUpId,
  String status = 'credited',
}) => {
  'top_up_id': id,
  'status': status,
  'amount_vnd': 200000,
  'points_redeemed': 600,
  'points_discount_vnd': 6000,
  'amount_paid_vnd': 194000,
  'created_at': '2026-11-29T01:00:00.000Z',
  'expires_at': '2026-11-29T01:15:00.000Z',
  'payment_url': status == 'pending'
      ? 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?vnp_OrderInfo=fixture'
      : null,
};
Map<String, Object?> invoiceLinkJson({String? url}) => {
  'url': url ?? invoiceUrl(),
  'expires_at': DateTime.now()
      .toUtc()
      .add(const Duration(minutes: 5))
      .toIso8601String(),
};

Future<DriverApiSession> signedInvoiceSession(
  Future<ResponseBody> Function(RequestOptions) handler,
) async {
  final session = DriverApiSession(
    invoiceConfig,
    adapter: DriverApiFixture(
      (request) async => switch (request.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account(id: '7', withVehicle: false)),
        _ => handler(request),
      },
    ),
  );
  addTearDown(session.dispose);
  await session.signIn('fixture@example.invalid', 'fixture password');
  return session;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  for (final (raw, accepted) in <(Object?, bool)>[
    (null, true),
    (topUpId, true),
    ('9223372036854775807', true),
    (7, false),
    ('01', false),
    ('0', false),
    ('-1', false),
    ('9223372036854775808', false),
    ('1/2', false),
    ('', false),
  ]) {
    test('ledger canonical top_up_id $raw accepted=$accepted', () async {
      final session = await signedInvoiceSession(
        (r) async => reply(200, {
          'items': [
            {
              'transaction_id': '99',
              'transaction_type': 'top_up',
              'amount_vnd': 200000,
              'created_at': '2026-11-29T01:00:00Z',
              'session_id': null,
              'top_up_id': raw,
            },
          ],
          'page': 1,
          'page_size': 20,
          'total': 1,
        }),
      );
      final result = ApiChargingCreditRepository(
        session,
      ).transactions(invoiceScope, 1).result;
      if (accepted) {
        final row = (await result).items.single;
        expect(row.topUpId, raw);
        expect(row.transactionId, '99');
      } else {
        await expectLater(result, throwsFormatException);
      }
    });
  }
  test('missing ledger link never inferred from transaction ID', () async {
    final session = await signedInvoiceSession(
      (r) async => reply(200, {
        'items': [
          {
            'transaction_id': '99',
            'transaction_type': 'top_up',
            'amount_vnd': 200000,
            'created_at': '2026-11-29T01:00:00Z',
          },
        ],
        'page': 1,
        'page_size': 20,
        'total': 1,
      }),
    );
    expect(
      (await ApiChargingCreditRepository(
        session,
      ).transactions(invoiceScope, 1).result).items.single.topUpId,
      isNull,
    );
  });
  for (final (child, expected, canOpen)
      in <(Object?, TopUpInvoiceStatus, bool)>[
        (null, TopUpInvoiceStatus.notCreated, false),
        (invoiceChild(), TopUpInvoiceStatus.issued, true),
        (invoiceChild(file: false), TopUpInvoiceStatus.issued, false),
        for (final (raw, status) in [
          ('requested', TopUpInvoiceStatus.requested),
          ('failed', TopUpInvoiceStatus.failed),
          ('needs_review', TopUpInvoiceStatus.needsReview),
        ])
          (invoiceChild(status: raw), status, false),
        (invoiceChild(status: 'future'), TopUpInvoiceStatus.unknown, false),
        (true, TopUpInvoiceStatus.unknown, false),
        (
          {...invoiceChild(), 'file_available': 'true'},
          TopUpInvoiceStatus.unknown,
          false,
        ),
        (
          {...invoiceChild(), 'invoice_no': 123},
          TopUpInvoiceStatus.unknown,
          false,
        ),
        (
          {...invoiceChild(), 'issued_at': 'bad'},
          TopUpInvoiceStatus.unknown,
          false,
        ),
        (
          {'status': 'issued', 'file_available': true},
          TopUpInvoiceStatus.unknown,
          false,
        ),
      ]) {
    test('invoice child $child preserves receipt, gate=$canOpen', () async {
      final session = await signedInvoiceSession(
        (r) async => reply(200, {...topUpReceipt(), 'invoice': child}),
      );
      final detail = await ApiTopUpDetailRepository(
        session,
        invoicePolicy,
      ).read(invoiceScope, topUpId).result;
      expect(detail.order.amountPaidVnd, 194000);
      expect(detail.invoice.status, expected);
      expect(detail.invoice.canOpen, canOpen);
    });
  }
  test(
    'absent invoice remains unavailable; mismatched detail and owned 404 distinguished',
    () async {
      Object response = topUpReceipt();
      var status = 200;
      final session = await signedInvoiceSession(
        (r) async => reply(status, response),
      );
      final repo = ApiTopUpDetailRepository(session, invoicePolicy);
      expect(
        (await repo.read(invoiceScope, topUpId).result).invoice.status,
        TopUpInvoiceStatus.unavailable,
      );
      response = topUpReceipt(id: '8');
      await expectLater(
        repo.read(invoiceScope, topUpId).result,
        throwsA(
          isA<TopUpDetailException>().having(
            (e) => e.issue,
            'issue',
            TopUpDetailIssue.invalidData,
          ),
        ),
      );
      status = 404;
      response = {'error': 'not_found'};
      await expectLater(
        repo.read(invoiceScope, topUpId).result,
        throwsA(
          isA<TopUpDetailException>().having(
            (e) => e.issue,
            'issue',
            TopUpDetailIssue.notFound,
          ),
        ),
      );
    },
  );
  test(
    'fresh bodyless JWT POST; shared 401 refresh and exactly one replay',
    () async {
      var calls = 0;
      var renews = 0;
      final session = await signedInvoiceSession((r) async {
        if (r.path == 'auth/refresh') {
          renews++;
          return reply(200, tokens(accessB, login: false));
        }
        expect(r.path, '$detailPath/invoice-link');
        expect(r.method, 'POST');
        expect(r.data, isNull);
        expect(r.queryParameters, isEmpty);
        expect(r.headers['Idempotency-Key'], isNull);
        calls++;
        expect(
          r.headers['Authorization'],
          'Bearer ${calls == 1 ? accessA : accessB}',
        );
        return calls == 1
            ? reply(401, {'error': 'unauthorized'})
            : reply(200, invoiceLinkJson());
      });
      final repo = ApiTopUpDetailRepository(session, invoicePolicy);
      expect(
        (await repo.invoiceLink(invoiceScope, topUpId).result).url,
        invoiceUrl(),
      );
      expect(calls, 2);
      expect(renews, 1);
      await repo.invoiceLink(invoiceScope, topUpId).result;
      expect(calls, 3);
    },
  );
  test(
    'cancellation during refresh prevents invoice replay; new principal cannot read',
    () async {
      final refreshing = Completer<void>();
      final renew = Completer<ResponseBody>();
      var calls = 0;
      final session = await signedInvoiceSession((r) async {
        if (r.path == 'auth/refresh') {
          refreshing.complete();
          return renew.future;
        }
        calls++;
        return reply(401, {'error': 'unauthorized'});
      });
      final cancel = CancelToken();
      final result = session.createInvoiceLink('7', topUpId, cancel);
      final assertion = expectLater(result, throwsA(isA<DriverApiException>()));
      await refreshing.future;
      cancel.cancel();
      renew.complete(reply(200, tokens(accessB, login: false)));
      await assertion;
      expect(calls, 1);
      await expectLater(
        session.readTopUp('8', topUpId, CancelToken()),
        throwsA(isA<DriverApiException>()),
      );
      expect(calls, 1);
    },
  );
  for (final (status, code, expected) in [
    (404, 'not_found', InvoiceOpenIssue.notFound),
    (404, 'invoice_file_unavailable', InvoiceOpenIssue.fileUnavailable),
    (409, 'invoice_not_issued', InvoiceOpenIssue.notIssued),
    (503, 'invoice_unavailable', InvoiceOpenIssue.serviceUnavailable),
    (503, 'auth_unavailable', InvoiceOpenIssue.serviceUnavailable),
  ]) {
    test('invoice transport maps $status $code', () async {
      final session = await signedInvoiceSession(
        (r) async => reply(status, {'error': code, 'status': 'requested'}),
      );
      await expectLater(
        ApiTopUpDetailRepository(
          session,
          invoicePolicy,
        ).invoiceLink(invoiceScope, topUpId).result,
        throwsA(
          isA<InvoiceOpenException>().having((e) => e.issue, 'issue', expected),
        ),
      );
    });
  }
  test(
    'signed URL rejects foreign origins, unsafe syntax, expiry and invalid timestamps',
    () {
      final now = DateTime.utc(2026, 11, 29);
      final expiry = now.add(const Duration(minutes: 5));
      final valid = invoiceUrl();
      expect(
        invoicePolicy.decode({
          'url': valid,
          'expires_at': expiry.toIso8601String(),
        }, now: now).url,
        valid,
      );
      for (final url in [
        invoiceUrl(origin: 'https://other.invalid'),
        invoiceUrl(origin: 'http://fixture.invalid'),
        invoiceUrl(origin: 'https://fixture.invalid:444'),
        invoiceUrl(origin: 'https://user@fixture.invalid'),
        '$valid#fragment',
        '$valid&t=$invoiceToken',
        '$valid&other=1',
        '$valid\n',
        valid.replaceFirst('file?', 'file/?'),
        valid.replaceFirst('e-invoices', '%65-invoices'),
        valid.replaceFirst('?t=', '?%74='),
        valid.replaceFirst('?t=', r'\?t='),
        valid.replaceFirst('file?', '../file?'),
        '$valid%00',
        valid.replaceFirst(invoiceToken, 'a.b'),
        valid.replaceFirst(invoiceToken, '${'a' * 470}.${'b' * 43}'),
      ]) {
        expect(
          invoicePolicy.accepts(InvoiceLink(url, expiry), now: now),
          isFalse,
          reason: url,
        );
      }
      expect(invoicePolicy.accepts(InvoiceLink(valid, now), now: now), isFalse);
      for (final raw in [
        null,
        123,
        'bad',
        '2026-11-29T00:05:00+00:00',
        '2026-11-29T00:05:00Z\n',
        '2026-11-99T00:05:00Z',
        '2026-11-29T25:05:00Z',
      ]) {
        expect(
          () =>
              invoicePolicy.decode({'url': valid, 'expires_at': raw}, now: now),
          throwsA(isA<InvoiceOpenException>()),
        );
      }
      for (final host in ['localhost', '127.0.0.1', '10.0.2.2']) {
        final config = ApiConfig.parse(
          'http://$host:3000/api/driver/v1',
          allowTunnelHttp: true,
        );
        final link = InvoiceLink(
          invoiceUrl(origin: 'http://$host:3000'),
          expiry,
        );
        expect(
          InvoiceLinkPolicy(
            config,
            allowTunnelHttp: true,
          ).accepts(link, now: now),
          isTrue,
        );
        expect(
          InvoiceLinkPolicy(
            config,
            allowTunnelHttp: false,
          ).accepts(link, now: now),
          isFalse,
        );
      }
    },
  );
  test(
    'native bridge receives only exact signed URL, origin and expiry; failures are honest',
    () async {
      const channel = MethodChannel('powerme/invoice_pdf');
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      var calls = 0;
      var platformFailure = false;
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls++;
        expect(call.method, 'openInvoice');
        expect((call.arguments as Map).keys.toSet(), {
          'url',
          'expectedOrigin',
          'expiresAt',
        });
        expect((call.arguments as Map)['url'], invoiceUrl());
        expect(
          (call.arguments as Map)['expectedOrigin'],
          invoiceConfig.baseUrl.origin,
        );
        expect(call.arguments.toString(), isNot(contains(accessA)));
        if (platformFailure) throw PlatformException(code: 'unavailable');
        return true;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final link = invoicePolicy.decode(invoiceLinkJson());
      expect(await openInvoicePdf(link, invoicePolicy), isTrue);
      platformFailure = true;
      expect(await openInvoicePdf(link, invoicePolicy), isFalse);
      expect(
        await openInvoicePdf(
          InvoiceLink('https://foreign.invalid/', link.expiresAt),
          invoicePolicy,
        ),
        isFalse,
      );
      expect(calls, 2);
      messenger.setMockMethodCallHandler(channel, null);
      expect(await openInvoicePdf(link, invoicePolicy), isFalse);
    },
  );
}
