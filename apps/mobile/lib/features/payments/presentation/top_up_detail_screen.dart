import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/flow_page.dart';
import '../../auth/application/auth_controller.dart';
import '../../profile/application/profile_controller.dart';
import '../application/top_up_detail_controller.dart';
import '../domain/credit_top_up.dart';
import '../domain/top_up_detail.dart';

class TopUpDetailScreen extends ConsumerStatefulWidget {
  const TopUpDetailScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<TopUpDetailScreen> createState() => _TopUpDetailScreenState();
}

class _TopUpDetailScreenState extends ConsumerState<TopUpDetailScreen>
    with WidgetsBindingObserver {
  final Object _routeOwner = Object();
  TopUpDetailController? _controller;
  bool get _visible =>
      mounted &&
      (ModalRoute.of(context)?.isCurrent ?? true) &&
      (WidgetsBinding.instance.lifecycleState == null ||
          WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed);
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  void _sync() {
    final controller = _controller;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && identical(controller, _controller)) {
        controller?.setVisible(_visible);
      }
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _controller?.setVisible(_visible);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _controller?.sourceVisible = null;
    _controller?.setVisible(false, notify: false);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppCopy(ref.watch(profileControllerProvider).profile.language);
    final target = (scope: ref.watch(authScopeProvider), id: widget.id);
    final controller = ref.watch(
      topUpDetailControllerProvider((target: target, owner: _routeOwner)),
    );
    if (!identical(controller, _controller)) {
      _controller?.sourceVisible = null;
      _controller?.setVisible(false, notify: false);
      _controller = controller;
      controller.sourceVisible = () => _visible;
      _sync();
    }
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        final detail = controller.detail;
        return FlowPage(
          title: copy.text('Chi tiết nạp tín dụng', 'Top-up details'),
          backLocation: '/credit',
          backTooltip: copy.back,
          children: [
            if (controller.loading)
              LinearProgressIndicator(
                semanticsLabel: copy.text(
                  'Đang tải giao dịch',
                  'Loading top-up',
                ),
              ),
            if (controller.issue case final issue?)
              FailureNotice(switch (issue) {
                TopUpDetailIssue.notFound => copy.text(
                  'Không tìm thấy giao dịch nạp của bạn.',
                  'This top-up was not found in your account.',
                ),
                TopUpDetailIssue.invalidData => copy.text(
                  'Chưa đọc được thông tin giao dịch. Vui lòng thử lại.',
                  'Top-up details could not be read. Please retry.',
                ),
                TopUpDetailIssue.unavailable => copy.text(
                  'Chưa tải được giao dịch. Vui lòng thử lại.',
                  'Top-up details are unavailable. Please retry.',
                ),
              }),
            if (detail != null) ...[
              HeroCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      copy.text('Số tiền nạp tín dụng', 'Credit top-up amount'),
                      style: Theme.of(context).textTheme.labelLarge,
                    ),
                    const SizedBox(height: 8),
                    Text(
                      vnd(detail.order.amountVnd, copy: copy),
                      style: Theme.of(context).textTheme.headlineLarge
                          ?.copyWith(color: PowerMeColors.teal),
                    ),
                    const SizedBox(height: 12),
                    ValueLine(
                      copy.text('Số tiền thanh toán', 'Payment amount'),
                      vnd(detail.order.amountPaidVnd, copy: copy),
                    ),
                    ValueLine(
                      copy.text('Điểm sử dụng', 'Points selected'),
                      localeNumber(detail.order.points, copy),
                    ),
                    ValueLine(
                      copy.text('Giảm bằng điểm', 'Points discount'),
                      vnd(detail.order.discountVnd, copy: copy),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      _paymentStatus(detail.order.status, copy),
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 8),
                    Text(
                      copy.text(
                        'Mã giao dịch nạp: ${detail.order.id}',
                        'Top-up ID: ${detail.order.id}',
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              InfoCard(
                children: [
                  Text(
                    copy.text('Hóa đơn điện tử', 'E-invoice'),
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  Text(_invoiceStatus(detail.invoice.status, copy)),
                  if (detail.invoice.number case final number?)
                    ValueLine(
                      copy.text('Số hóa đơn', 'Invoice number'),
                      number,
                    ),
                  if (detail.invoice.issuedAt case final date?)
                    ValueLine(
                      copy.text('Ngày phát hành', 'Issued at'),
                      ictDateTime(date),
                    ),
                  if (detail.invoice.canOpen) ...[
                    FilledButton.icon(
                      key: const Key('open-invoice-pdf'),
                      onPressed: controller.opening || controller.loading
                          ? null
                          : controller.openInvoice,
                      icon: const Icon(Icons.open_in_new_rounded),
                      label: Text(
                        controller.opening
                            ? copy.text('Đang mở hóa đơn…', 'Opening invoice…')
                            : copy.text('Xem hóa đơn PDF', 'View invoice PDF'),
                        textAlign: TextAlign.center,
                      ),
                    ),
                    Text(
                      copy.text(
                        'PDF mở bằng trình duyệt, có thể mất khoảng 20–25 giây. Nếu link hết hạn hoặc tải lỗi, quay lại và bấm xem lần nữa.',
                        'The PDF opens in your browser and may take about 20–25 seconds. If the link expires or loading fails, return and tap again.',
                      ),
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                  if (controller.invoiceIssue case final issue?)
                    FailureNotice(_invoiceError(issue, copy)),
                ],
              ),
              InfoCard(
                children: [
                  Text(
                    copy.text('Thông tin giao dịch', 'Transaction details'),
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  ValueLine(
                    copy.text('Thời gian tạo', 'Created at'),
                    ictDateTime(detail.order.createdAt),
                  ),
                  ValueLine(
                    copy.text('Hạn thanh toán', 'Payment expires at'),
                    ictDateTime(detail.order.expiresAt),
                    showDivider: false,
                  ),
                ],
              ),
              if (detail.order.status == TopUpStatus.refunded ||
                  detail.order.refundStatus != null)
                InfoCard(
                  children: [
                    Text(
                      copy.text('Hoàn tiền', 'Refund'),
                      style: Theme.of(context).textTheme.titleLarge,
                    ),
                    Text(switch (detail.order.refundStatus) {
                      TopUpRefundStatus.done => copy.text(
                        'Admin đã ghi nhận kết quả hoàn tiền thủ công. Điều này chưa xác nhận tiền đã về ngân hàng.',
                        'An administrator recorded the manual refund result. This does not confirm that the funds have reached your bank.',
                      ),
                      TopUpRefundStatus.failed => copy.text(
                        'Hoàn tiền cần hỗ trợ xử lý. Vui lòng liên hệ hỗ trợ.',
                        'The refund needs attention. Please contact support.',
                      ),
                      _ => copy.text(
                        'Đang hoàn tiền. Chưa có kết quả hoàn tiền được ghi nhận.',
                        'Refund in progress. No refund result has been recorded yet.',
                      ),
                    }),
                  ],
                ),
            ],
            OutlinedButton.icon(
              key: const Key('refresh-top-up-detail'),
              onPressed: controller.loading || controller.opening
                  ? null
                  : controller.refresh,
              icon: const Icon(Icons.refresh_rounded),
              label: Text(
                copy.text('Kiểm tra lại', 'Refresh details'),
                textAlign: TextAlign.center,
              ),
            ),
          ],
        );
      },
    );
  }
}

String _paymentStatus(TopUpStatus status, AppCopy copy) => switch (status) {
  TopUpStatus.pending => copy.text(
    'Đang chờ xác nhận thanh toán',
    'Awaiting payment confirmation',
  ),
  TopUpStatus.credited => copy.text('Đã ghi nhận tín dụng', 'Credit posted'),
  TopUpStatus.failed => copy.text(
    'Thanh toán không thành công',
    'Payment failed',
  ),
  TopUpStatus.expired => copy.text('Giao dịch đã hết hạn', 'Top-up expired'),
  TopUpStatus.refunded => copy.text(
    'Giao dịch chuyển sang hoàn tiền',
    'Top-up moved to refund',
  ),
};

String _invoiceStatus(TopUpInvoiceStatus status, AppCopy copy) =>
    switch (status) {
      TopUpInvoiceStatus.unavailable => copy.text(
        'Chưa có thông tin hóa đơn.',
        'Invoice information is unavailable.',
      ),
      TopUpInvoiceStatus.notCreated => copy.text(
        'Chưa tạo hóa đơn.',
        'No invoice has been created yet.',
      ),
      TopUpInvoiceStatus.requested => copy.text(
        'Hóa đơn đang được phát hành.',
        'The invoice is being issued.',
      ),
      TopUpInvoiceStatus.issued => copy.text(
        'Hóa đơn đã phát hành.',
        'Invoice issued.',
      ),
      TopUpInvoiceStatus.failed => copy.text(
        'Chưa phát hành được hóa đơn. Trạng thái thanh toán không thay đổi.',
        'Invoice issuance failed. Payment status is unchanged.',
      ),
      TopUpInvoiceStatus.needsReview => copy.text(
        'Hóa đơn cần kiểm tra. Trạng thái thanh toán không thay đổi.',
        'The invoice needs review. Payment status is unchanged.',
      ),
      TopUpInvoiceStatus.unknown => copy.text(
        'Chưa đọc được trạng thái hóa đơn. Vui lòng kiểm tra lại.',
        'The invoice status could not be read. Please refresh.',
      ),
    };

String _invoiceError(InvoiceOpenIssue issue, AppCopy copy) => switch (issue) {
  InvoiceOpenIssue.notFound => copy.text(
    'Không tìm thấy hóa đơn của giao dịch này. Vui lòng kiểm tra lại.',
    'No invoice was found for this top-up. Please refresh.',
  ),
  InvoiceOpenIssue.fileUnavailable => copy.text(
    'Hóa đơn này chưa xem được dưới dạng PDF.',
    'A PDF is not available for this invoice.',
  ),
  InvoiceOpenIssue.notIssued => copy.text(
    'Hóa đơn đang được phát hành, thử lại sau.',
    'The invoice is being issued. Please retry later.',
  ),
  InvoiceOpenIssue.serviceUnavailable => copy.text(
    'Chưa xem được hóa đơn lúc này. Vui lòng thử lại sau.',
    'Invoices are unavailable right now. Please retry later.',
  ),
  InvoiceOpenIssue.invalidLink => copy.text(
    'Link hóa đơn không hợp lệ hoặc đã hết hạn. Bấm xem để lấy link mới.',
    'The invoice link is invalid or expired. Tap View to request a new link.',
  ),
  InvoiceOpenIssue.launchFailed => copy.text(
    'Chưa mở được trình duyệt. Vui lòng bấm xem để thử lại.',
    'The browser could not be opened. Tap View to retry.',
  ),
  InvoiceOpenIssue.retry => copy.text(
    'Chưa tải được link hóa đơn. Vui lòng bấm xem để thử lại.',
    'The invoice link is unavailable. Tap View to retry.',
  ),
};
