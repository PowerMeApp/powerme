import 'package:flutter/services.dart';
import 'package:flutter/material.dart';

import '../../../core/l10n/app_copy.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/flow_page.dart';
import '../domain/charge_session.dart';
import 'charge_energy_label.dart';
import 'charge_mode_widgets.dart';

class ChargeStatementCard extends StatelessWidget {
  const ChargeStatementCard({
    super.key,
    required this.copy,
    required this.statement,
    required this.issue,
    required this.retry,
    required this.sessionId,
    this.onClose,
    this.progress,
  });

  final AppCopy copy;
  final PostedChargeStatement? statement;
  final ChargeSessionIssue? issue;
  final VoidCallback? retry;
  final String sessionId;
  final VoidCallback? onClose;
  final ChargeProgress? progress;

  @override
  Widget build(BuildContext context) => Theme(
    data: Theme.of(context).copyWith(
      colorScheme: Theme.of(
        context,
      ).colorScheme.copyWith(onSurfaceVariant: PowerMeColors.text),
    ),
    child: Builder(builder: _content),
  );

  Widget _content(BuildContext context) {
    final posted = statement;
    final type = Theme.of(context).textTheme;
    final details = posted?.details;
    final fee = details?.idleFee;
    final itemized = fee != null || details?.totalVnd != null;
    final pendingFee = fee?.state == StatementIdleFeeState.pending;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Semantics(
                header: true,
                child: Text(
                  copy.text('Bảng kê phiên sạc', 'Charging statement'),
                  style: type.headlineSmall?.copyWith(
                    color: PowerMeColors.gold,
                  ),
                ),
              ),
            ),
            if (onClose != null)
              IconButton.filledTonal(
                tooltip: copy.text('Đóng bảng kê', 'Close statement'),
                onPressed: onClose,
                icon: const Icon(Icons.close),
              ),
          ],
        ),
        const SizedBox(height: 12),
        if (posted != null) ...[
          Align(
            alignment: Alignment.centerLeft,
            child: Text(
              itemized
                  ? copy.text('Tiền điện đã quyết toán', 'Energy settled')
                  : copy.text('Đã quyết toán', 'Settled'),
              style: type.labelLarge?.copyWith(color: PowerMeColors.teal),
            ),
          ),
          const SizedBox(height: 12),
          HeroCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  itemized
                      ? pendingFee
                            ? copy.text('Tổng đã ghi nhận', 'Posted total')
                            : copy.text('Tổng cộng', 'Total')
                      : copy.text('Tín dụng đã trừ', 'Credit debited'),
                  style: type.labelLarge,
                ),
                const SizedBox(height: 4),
                Text(
                  itemized && details?.totalVnd == null
                      ? '—'
                      : vnd(
                          -(itemized ? details!.totalVnd! : posted.amountVnd),
                          copy: copy,
                        ),
                  style: type.headlineLarge?.copyWith(
                    color: PowerMeColors.gold,
                  ),
                ),
                if (itemized) ...[
                  const Divider(height: 24),
                  ValueLine(
                    copy.text('Tiền điện đã trừ', 'Energy debited'),
                    vnd(-posted.amountVnd, copy: copy),
                  ),
                  if (fee != null)
                    ValueLine(
                      copy.text('Phí chiếm chỗ', 'Idle fee'),
                      switch (fee.state) {
                        StatementIdleFeeState.pending => copy.text(
                          'Chưa chốt',
                          'Pending',
                        ),
                        StatementIdleFeeState.notCharged => copy.text(
                          'Không thu',
                          'Not charged',
                        ),
                        StatementIdleFeeState.finalized => vnd(
                          -fee.amountVnd!,
                          copy: copy,
                        ),
                        StatementIdleFeeState.unknown => copy.text(
                          'Chưa có thông tin',
                          'Unavailable',
                        ),
                      },
                    ),
                  if (pendingFee)
                    Text(
                      copy.text(
                        'Phí chiếm chỗ chưa chốt. Tổng có thể thay đổi. Rút súng khi sạc xong rồi cập nhật bảng kê.',
                        'Idle fee pending. The total may change. Unplug when charging ends, then refresh the statement.',
                      ),
                    ),
                  if (issue != null)
                    FailureNotice(
                      copy.text(
                        'Chưa cập nhật được bảng kê. Số tiền hiển thị là lần tải gần nhất.',
                        'The statement could not be refreshed. Amounts shown are from the last read.',
                      ),
                    ),
                  if (fee?.refreshable == true)
                    OutlinedButton(
                      key: const Key('refresh-idle-fee'),
                      onPressed: retry,
                      child: Text(
                        copy.text('Cập nhật bảng kê', 'Refresh statement'),
                      ),
                    ),
                ],
                const Divider(height: 24),
                ValueLine(
                  copy.text('Điểm nhận được', 'Points earned'),
                  localeNumber(posted.earnedPoints, copy),
                  showDivider: false,
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          HeroCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  copy.text('Điện năng quyết toán', 'Settled energy'),
                  style: type.labelLarge,
                ),
                const SizedBox(height: 6),
                Text(
                  chargeEnergyLabel(posted.energyWh, copy),
                  style: type.titleLarge?.copyWith(color: PowerMeColors.teal),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          InfoCard(
            spacing: 0,
            children: [
              ValueLine(copy.text('Mã phiên sạc', 'Session ID'), sessionId),
              TextButton.icon(
                onPressed: () =>
                    Clipboard.setData(ClipboardData(text: sessionId)),
                icon: const Icon(Icons.copy),
                label: Text(copy.text('Sao chép mã phiên', 'Copy session ID')),
              ),
              if (progress != null) ...[
                ValueLine(
                  copy.text('Chế độ sạc', 'Charging mode'),
                  chargeModeLabel(progress!.billingMode, copy),
                ),
                ValueLine(
                  copy.text('Mục tiêu', 'Target'),
                  chargeTargetLabel(
                    progress!.billingMode,
                    progress!.limitValue,
                    copy,
                  ),
                ),
              ],
              ValueLine(
                copy.text('Ngày lập', 'Posted'),
                ictDateTime(posted.createdAt),
                showDivider: false,
              ),
            ],
          ),
          if (posted.details case final details?) ...[
            if (details.startedAt != null)
              ValueLine(
                copy.text('Bắt đầu', 'Started'),
                ictDateTime(details.startedAt!),
              ),
            if (details.stoppedAt != null)
              ValueLine(
                copy.text('Kết thúc', 'Stopped'),
                ictDateTime(details.stoppedAt!),
              ),
            if (details.siteName != null)
              ValueLine(copy.text('Trạm', 'Site'), details.siteName!),
            if (details.vehicleLabel != null)
              ValueLine(copy.text('Xe', 'Vehicle'), details.vehicleLabel!),
            if (details.displayCode != null)
              ValueLine(
                copy.text('Trụ / súng', 'Charger / gun'),
                '${details.displayCode} / ${details.connectorNo ?? '—'}',
              ),
            if (details.segments.isNotEmpty ||
                details.grossVnd != null ||
                details.roundingVnd != null ||
                details.creditCappedVnd != null)
              ExpansionTile(
                title: Text(copy.text('Chi tiết giá điện', 'Tariff breakdown')),
                children: [
                  for (final segment in details.segments)
                    InfoCard(
                      children: [
                        Text(switch (segment.label) {
                          'off_peak' => copy.text('Giờ thấp điểm', 'Off-peak'),
                          'peak' => copy.text('Giờ cao điểm', 'Peak'),
                          _ => copy.text('Giờ bình thường', 'Normal'),
                        }),
                        Text(
                          '${ictDateTime(segment.from)} / ${ictDateTime(segment.to)}',
                        ),
                        ValueLine(
                          copy.text('Điện năng', 'Energy'),
                          chargeEnergyLabel(segment.energyWh, copy),
                        ),
                        ValueLine(
                          copy.text('Đơn giá / kWh', 'Rate / kWh'),
                          vnd(segment.rateVnd, copy: copy),
                        ),
                        ValueLine(
                          copy.text('Thành tiền', 'Amount'),
                          vnd(segment.amountVnd, copy: copy),
                        ),
                      ],
                    ),
                  if (details.roundingVnd != null)
                    ValueLine(
                      copy.text('Làm tròn', 'Rounding'),
                      vnd(details.roundingVnd, copy: copy, signed: true),
                    ),
                  if (details.grossVnd != null)
                    ValueLine(
                      copy.text('Trước giới hạn tín dụng', 'Before credit cap'),
                      vnd(details.grossVnd, copy: copy),
                    ),
                  if (details.creditCappedVnd != null)
                    ValueLine(
                      copy.text(
                        'Phần không trừ do giới hạn tín dụng',
                        'Credit cap reduction',
                      ),
                      '${details.creditCappedVnd! > 0 ? '−' : ''}${vnd(details.creditCappedVnd, copy: copy)}',
                    ),
                  ValueLine(
                    copy.text('Tín dụng đã trừ', 'Credit debited'),
                    vnd(-posted.amountVnd, copy: copy),
                  ),
                ],
              ),
            if (details.pricingNote != null) Text(details.pricingNote!),
            if (details.adjustments.isNotEmpty)
              InfoCard(
                children: [
                  Text(
                    copy.text(
                      'Điều chỉnh sau quyết toán',
                      'Post-settlement adjustments',
                    ),
                  ),
                  Text(
                    copy.text(
                      'Các khoản này không thay đổi số tiền bảng kê ban đầu.',
                      'These entries do not change the original statement debit.',
                    ),
                  ),
                  for (final adjustment in details.adjustments)
                    ValueLine(
                      ictDateTime(adjustment.at),
                      '${adjustment.amountVnd > 0 ? '+' : ''}${vnd(adjustment.amountVnd, copy: copy)}',
                    ),
                ],
              ),
          ],
        ] else if (issue != null) ...[
          FailureNotice(switch (issue!) {
            ChargeSessionIssue.unavailable => copy.text(
              'Bảng kê chưa có. Bạn có thể thử tải lại.',
              'The statement is not available yet. You can try again.',
            ),
            ChargeSessionIssue.retry => copy.text(
              'Chưa tải được bảng kê.',
              'The statement could not be loaded.',
            ),
          }),
          OutlinedButton(
            onPressed: retry,
            child: Text(copy.text('Tải lại bảng kê', 'Retry statement')),
          ),
        ] else ...[
          Semantics(
            liveRegion: true,
            child: Text(copy.text('Đang tải bảng kê…', 'Loading statement…')),
          ),
          const SizedBox(height: 16),
        ],
      ],
    );
  }
}
