import '../../../core/widgets/history_transaction_row.dart';
import '../../../core/widgets/history_month_selector.dart';
import 'package:flutter/material.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/widgets/flow_page.dart';
import '../domain/owned_sessions.dart';
import '../domain/charging.dart';
import 'charge_energy_label.dart';
import 'charging_screens.dart';

String sessionOriginLabel(SessionOrigin origin, AppCopy copy) =>
    switch (origin) {
      SessionOrigin.appQr => copy.text('Ứng dụng / QR', 'App / QR'),
      SessionOrigin.rfid => 'RFID',
      SessionOrigin.hmiPassword => copy.text(
        'Mật khẩu tại trụ',
        'Charger password',
      ),
      SessionOrigin.freeVend => copy.text('Sạc tại trụ', 'Charger session'),
      SessionOrigin.unknown => copy.text('Chưa rõ nguồn', 'Unknown source'),
    };

class OwnedSessionCard extends StatelessWidget {
  const OwnedSessionCard({
    super.key,
    required this.item,
    required this.copy,
    required this.onProgress,
    this.onStatement,
    this.compact = false,
    this.exactTime = false,
  });
  final OwnedSessionSummary item;
  final AppCopy copy;
  final VoidCallback? onProgress;
  final VoidCallback? onStatement;
  final bool compact;
  final bool exactTime;
  @override
  Widget build(BuildContext context) => compact
      ? _compact(context)
      : InfoCard(
          spacing: 12,
          children: [
            Text(
              item.siteName ?? copy.text('Chưa rõ trạm', 'Unknown station'),
              style: Theme.of(context).textTheme.titleMedium,
            ),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                StatusBadge(
                  item.status == SessionState.closed
                      ? copy.text('Đã dừng', 'Stopped')
                      : sessionLabel(item.status, copy),
                ),
                StatusBadge(sessionOriginLabel(item.origin, copy)),
              ],
            ),
            if (!compact)
              ValueLine(copy.text('Mã phiên sạc', 'Session ID'), item.id),
            ValueLine(
              copy.text('Bắt đầu', 'Started'),
              compactHistoryTime(item.startedAt),
            ),
            if (!compact && item.stoppedAt != null)
              ValueLine(
                copy.text('Kết thúc', 'Stopped'),
                ictDateTime(item.stoppedAt!),
              ),
            if (!compact)
              ValueLine(
                copy.text('Cổng', 'Connector'),
                '${item.displayCode ?? '—'} / ${item.connectorNo}',
              ),
            ValueLine(
              copy.text('Xe', 'Vehicle'),
              item.vehicleLabel ?? copy.text('Chưa rõ xe', 'Unknown vehicle'),
            ),
            ValueLine(
              copy.text('Điện năng khi dừng', 'Final energy'),
              item.energyWh == null
                  ? copy.text('Chưa có số đo', 'No reading yet')
                  : chargeEnergyLabel(item.energyWh!, copy),
            ),
            ValueLine(
              copy.text('Tín dụng đã trừ', 'Credit debited'),
              item.amountVnd == null
                  ? copy.text('Chưa có', 'Not available')
                  : vnd(-item.amountVnd!, copy: copy),
            ),
            if (!item.statementAvailable)
              Text(
                copy.text(
                  'Bảng kê chưa có.',
                  'The statement is not available yet.',
                ),
              ),
            if (onProgress == null) Text(_blocked),
            OutlinedButton(
              key: Key('open-owned-session-${item.id}'),
              onPressed: onProgress,
              child: Text(copy.text('Xem phiên', 'View session')),
            ),
            if (item.statementEligible && onStatement != null)
              FilledButton.tonal(
                onPressed: onStatement,
                child: Text(copy.text('Xem bảng kê', 'View statement')),
              ),
          ],
        );
  String get _blocked => copy.text(
    'Hoàn tất yêu cầu sạc hiện tại trước khi đổi phiên.',
    'Resolve the current charging request before switching sessions.',
  );
  Widget _compact(BuildContext context) => HistoryTransactionRow(
    key: Key('open-owned-session-${item.id}'),
    title: item.siteName ?? copy.text('Chưa rõ trạm', 'Unknown station'),
    subtitle:
        '${exactTime ? ictDateTime(item.startedAt) : compactHistoryTime(item.startedAt)} · ${sessionLabel(item.status, copy)} · ${sessionOriginLabel(item.origin, copy)} · ${item.energyWh == null ? copy.text('Chưa có số đo', 'No reading yet') : chargeEnergyLabel(item.energyWh!, copy)}',
    amount: item.amountVnd == null
        ? copy.text('Chưa có bảng kê', 'Statement pending')
        : '${copy.text('Tín dụng đã trừ', 'Credit debited')}: ${vnd(-item.amountVnd!, copy: copy)}',
    icon: Icons.ev_station_outlined,
    onTap: item.statementEligible && onStatement != null
        ? onStatement
        : onProgress,
    secondary:
        item.statementEligible && onStatement != null && onProgress != null
        ? Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: onProgress,
              child: Text(copy.text('Xem phiên', 'View session')),
            ),
          )
        : onProgress == null && !item.statementEligible
        ? Text(_blocked, style: Theme.of(context).textTheme.bodySmall)
        : null,
  );
}
