import 'phase3_fixture.dart';
import 'package:dio/dio.dart';
import '../driver_api_fixture.dart';

const loyaltyQuotePath = 'billing/top-ups/quote';
Map<String, Object?> loyaltyQuote({
  int available = 600,
  int maximum = 600,
  int discount = 6000,
}) => {
  'points_available': available,
  'max_points': maximum,
  'max_discount_vnd': discount,
};

DriverApiFixture loyaltyFixture({
  Future<ResponseBody> Function(RequestOptions)? quote,
  Future<ResponseBody> Function(RequestOptions)? summary,
  Future<ResponseBody> Function(RequestOptions)? history,
  String Function()? principal,
  Future<ResponseBody> Function(RequestOptions)? other,
}) => DriverApiFixture(
  (request) async => switch (request.path) {
    'auth/login' => reply(200, tokens(accessA)),
    'auth/logout' => reply(200, {'success': true}),
    'me' => reply(
      200,
      account(id: principal?.call() ?? '42', withVehicle: false),
    ),
    'credit' => reply(200, {
      'balance_vnd': 0,
      'held_vnd': 0,
      'available_vnd': 0,
      'unresolved_rfid_sessions': 0,
      'blocking_rfid_sessions': 0,
      'status': 'active',
      'updated_at': '2026-11-19T00:00:00Z',
    }),
    loyaltyQuotePath =>
      quote != null ? quote(request) : reply(200, loyaltyQuote()),
    'loyalty' =>
      summary != null ? summary(request) : reply(200, loyaltySummary()),
    'loyalty/transactions' =>
      history != null
          ? history(request)
          : reply(200, {
              'items': [],
              'total': 0,
              'page': request.queryParameters['page'],
              'page_size': 20,
            }),
    _ =>
      other != null
          ? other(request)
          : throw StateError(
              'Unexpected fixture request: ${request.method} ${request.path}',
            ),
  },
);
