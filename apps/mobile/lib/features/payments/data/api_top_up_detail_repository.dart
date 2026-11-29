import 'package:dio/dio.dart';
import '../../../core/api/driver_api_exception.dart';
import '../../../core/api/driver_api_session.dart';
import '../../../core/api/driver_api_values.dart';
import '../../auth/domain/auth_scope.dart';
import '../domain/credit_top_up.dart';
import '../domain/top_up_detail.dart';
import 'api_credit_top_up_repository.dart';
import 'invoice_pdf_launcher.dart';

class ApiTopUpDetailRepository implements TopUpDetailRepository {
  const ApiTopUpDetailRepository(this.session, this.policy);
  final DriverApiSession session;
  final InvoiceLinkPolicy policy;

  @override
  TopUpRead<TopUpDetail> read(AuthScope scope, String id) {
    final cancel = CancelToken();
    Future<TopUpDetail> load() async {
      try {
        final json = await session.readTopUp(scope.principalId, id, cancel);
        final order = decodeCreditTopUp(json);
        if (order.id != id) {
          throw const TopUpDetailException(TopUpDetailIssue.invalidData);
        }
        return TopUpDetail(order, _invoice(json));
      } on DriverApiException catch (error) {
        throw TopUpDetailException(
          error.status == 404
              ? TopUpDetailIssue.notFound
              : error.problem == DriverApiProblem.malformed
              ? TopUpDetailIssue.invalidData
              : TopUpDetailIssue.unavailable,
        );
      }
    }

    return (result: load(), cancel: cancel.cancel);
  }

  @override
  TopUpRead<InvoiceLink> invoiceLink(AuthScope scope, String id) {
    final cancel = CancelToken();
    Future<InvoiceLink> load() async {
      try {
        return policy.decode(
          await session.createInvoiceLink(scope.principalId, id, cancel),
        );
      } on DriverApiException catch (error) {
        throw InvoiceOpenException(switch ((error.status, error.code)) {
          (404, 'not_found') => InvoiceOpenIssue.notFound,
          (404, 'invoice_file_unavailable') => InvoiceOpenIssue.fileUnavailable,
          (409, 'invoice_not_issued') => InvoiceOpenIssue.notIssued,
          (503, 'invoice_unavailable' || 'auth_unavailable') =>
            InvoiceOpenIssue.serviceUnavailable,
          _ =>
            error.problem == DriverApiProblem.malformed
                ? InvoiceOpenIssue.invalidLink
                : InvoiceOpenIssue.retry,
        });
      }
    }

    return (result: load(), cancel: cancel.cancel);
  }
}

TopUpInvoice _invoice(Map<String, dynamic> json) {
  if (!json.containsKey('invoice')) {
    return const TopUpInvoice(TopUpInvoiceStatus.unavailable);
  }
  final raw = json['invoice'];
  if (raw == null) return const TopUpInvoice(TopUpInvoiceStatus.notCreated);
  if (raw is! Map<String, dynamic>) {
    return const TopUpInvoice(TopUpInvoiceStatus.unknown);
  }
  final status = switch (raw['status']) {
    'requested' => TopUpInvoiceStatus.requested,
    'issued' => TopUpInvoiceStatus.issued,
    'failed' => TopUpInvoiceStatus.failed,
    'needs_review' => TopUpInvoiceStatus.needsReview,
    _ => TopUpInvoiceStatus.unknown,
  };
  final number = raw['invoice_no'];
  final issued = raw['issued_at'];
  final date = driverApiTimestamp(issued);
  if (status == TopUpInvoiceStatus.unknown ||
      !raw.containsKey('invoice_no') ||
      !raw.containsKey('issued_at') ||
      (number != null &&
          (number is! String ||
              number.trim().isEmpty ||
              number.length > 256 ||
              RegExp(r'[\x00-\x1f\x7f]').hasMatch(number))) ||
      (issued != null && date == null) ||
      raw['file_available'] is! bool) {
    return const TopUpInvoice(TopUpInvoiceStatus.unknown);
  }
  return TopUpInvoice(
    status,
    number: number as String?,
    issuedAt: date,
    fileAvailable: raw['file_available'] as bool,
  );
}
