import '../../auth/domain/auth_scope.dart';
import 'credit_top_up.dart';

enum TopUpInvoiceStatus {
  unavailable,
  notCreated,
  requested,
  issued,
  failed,
  needsReview,
  unknown,
}

class TopUpInvoice {
  const TopUpInvoice(
    this.status, {
    this.number,
    this.issuedAt,
    this.fileAvailable = false,
  });
  final TopUpInvoiceStatus status;
  final String? number;
  final DateTime? issuedAt;
  final bool fileAvailable;
  bool get canOpen => status == TopUpInvoiceStatus.issued && fileAvailable;
}

typedef TopUpDetailTarget = ({AuthScope scope, String id});

class TopUpDetail {
  const TopUpDetail(this.order, this.invoice);
  final CreditTopUp order;
  final TopUpInvoice invoice;
}

class InvoiceLink {
  const InvoiceLink(this.url, this.expiresAt);
  final String url;
  final DateTime expiresAt;
}

enum TopUpDetailIssue { notFound, invalidData, unavailable }

enum InvoiceOpenIssue {
  notFound,
  fileUnavailable,
  notIssued,
  serviceUnavailable,
  invalidLink,
  launchFailed,
  retry,
}

class TopUpDetailException implements Exception {
  const TopUpDetailException(this.issue);
  final TopUpDetailIssue issue;
}

class InvoiceOpenException implements Exception {
  const InvoiceOpenException(this.issue);
  final InvoiceOpenIssue issue;
}

abstract interface class TopUpDetailRepository {
  TopUpRead<TopUpDetail> read(AuthScope scope, String id);
  TopUpRead<InvoiceLink> invoiceLink(AuthScope scope, String id);
}
