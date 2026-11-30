import 'package:flutter/services.dart';
import '../../../core/api/api_config.dart';
import '../domain/top_up_detail.dart';

const _channel = MethodChannel('powerme/invoice_pdf');
const invoiceFilePath = '/api/driver/v1/billing/e-invoices/file';
final _urlSyntax = RegExp(
  r'https?://[A-Za-z0-9.\[\]:-]+/api/driver/v1/billing/e-invoices/file\?t=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43})',
);
final _utcTimestamp = RegExp(
  r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$',
);

class InvoiceLinkPolicy {
  const InvoiceLinkPolicy(this.config, {required this.allowTunnelHttp});
  final ApiConfig config;
  final bool allowTunnelHttp;
  String get expectedOrigin => config.baseUrl.origin;

  InvoiceLink decode(Map<String, dynamic> json, {DateTime? now}) {
    final rawExpiry = json['expires_at'];
    final expires =
        rawExpiry is String &&
            _utcTimestamp.matchAsPrefix(rawExpiry)?.end == rawExpiry.length
        ? DateTime.tryParse(rawExpiry)
        : null;
    final raw = json['url'];
    if (raw is! String ||
        expires == null ||
        expires.toIso8601String().substring(0, 19) !=
            (rawExpiry as String).substring(0, 19)) {
      throw _invalid;
    }
    final link = InvoiceLink(raw, expires);
    if (!accepts(link, now: now)) throw _invalid;
    return link;
  }

  bool accepts(InvoiceLink link, {DateTime? now}) {
    final raw = link.url;
    if (raw.length > 1024 ||
        !link.expiresAt.isUtc ||
        !link.expiresAt.isAfter((now ?? DateTime.now()).toUtc())) {
      return false;
    }
    final match = _urlSyntax.matchAsPrefix(raw);
    if (match == null ||
        match.end != raw.length ||
        match.group(1)!.length > 512) {
      return false;
    }
    final uri = Uri.tryParse(raw);
    final base = config.baseUrl;
    if (uri == null ||
        uri.scheme != base.scheme ||
        uri.host != base.host ||
        uri.port != base.port ||
        uri.userInfo.isNotEmpty ||
        uri.hasFragment ||
        uri.path != invoiceFilePath ||
        (uri.hasPort && (uri.port < 1 || uri.port > 65535))) {
      return false;
    }
    return uri.scheme == 'https' ||
        uri.scheme == 'http' &&
            allowTunnelHttp &&
            const {'localhost', '127.0.0.1', '10.0.2.2'}.contains(uri.host);
  }
}

const _invalid = InvoiceOpenException(InvoiceOpenIssue.invalidLink);

Future<bool> openInvoicePdf(InvoiceLink link, InvoiceLinkPolicy policy) async {
  if (!policy.accepts(link)) return false;
  try {
    return await _channel.invokeMethod<bool>('openInvoice', {
          'url': link.url,
          'expectedOrigin': policy.expectedOrigin,
          'expiresAt': link.expiresAt.millisecondsSinceEpoch,
        }) ==
        true;
  } on MissingPluginException {
    return false;
  } on PlatformException {
    return false;
  }
}
