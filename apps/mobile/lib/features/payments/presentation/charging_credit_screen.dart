import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/l10n/app_copy.dart';
import '../../../core/widgets/visible_rows.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/flow_page.dart';
import '../../auth/application/auth_controller.dart';
import '../../charging/application/charge_session_controller.dart';
import '../../charging/domain/charge_session.dart';
import '../../charging/presentation/charge_statement_card.dart';
import '../../profile/application/profile_controller.dart';
import '../application/charging_credit_controller.dart';
import '../domain/charging_credit.dart';

class ChargingCreditScreen extends ConsumerStatefulWidget {
  const ChargingCreditScreen({super.key, this.historyOnly = false});

  final bool historyOnly;

  @override
  ConsumerState<ChargingCreditScreen> createState() =>
      _ChargingCreditScreenState();
}

class _ChargingCreditScreenState extends ConsumerState<ChargingCreditScreen> {
  @override
  Widget build(BuildContext context) {
    final copy = AppCopy(ref.watch(profileControllerProvider).profile.language);
    final history = widget.historyOnly;
    final scope = ref.watch(authScopeProvider);
    final credit = history ? null : ref.watch(chargingCreditProvider);
    final controller = ref.watch(creditTransactionsControllerProvider);
    final filter = history
        ? CreditLedgerFilter.all
        : ref.watch(creditLedgerFilterProvider);
    return VisibleRows(
      controller: controller,
      builder: (context, ledger) {
        final items = history
            ? ledger.items.sessionDebits.toList()
            : ledger.items.forFilter(filter).toList();
        return FlowPage(
          title: history
              ? copy.text('Lịch sử sạc', 'Charging history')
              : copy.text('Tín dụng sạc', 'Charging credit'),
          showBack: context.canPop(),
          showHeading: context.canPop(),
          backLocation: '/profile',
          backTooltip: copy.back,
          children: [
            if (history) ...[
              Semantics(
                header: true,
                child: Text(
                  copy.text('Phiên đã quyết toán', 'Settled charging sessions'),
                  style: Theme.of(context).textTheme.headlineSmall,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                copy.text(
                  'Xem số tiền đã trừ và bảng kê từng phiên.',
                  'See the amount debited and the statement for each session.',
                ),
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 16),
            ],
            if (credit != null) ...[
              _BalanceCard(
                credit: credit,
                copy: copy,
                onRefresh: () => ref.invalidate(chargingCreditProvider),
              ),
              const SizedBox(height: 24),
              Semantics(
                header: true,
                child: Text(
                  copy.text('Giao dịch tín dụng', 'Credit transactions'),
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              ),
              const SizedBox(height: 12),
            ],
            if (!history) ...[
              _LedgerFilterChoices(
                filter: filter,
                copy: copy,
                onSelect: ref.read(creditLedgerFilterProvider.notifier).select,
              ),
              const SizedBox(height: 12),
              if (filter != CreditLedgerFilter.all &&
                  ledger.hasNext &&
                  items.isNotEmpty) ...[
                Text(
                  copy.text(
                    'Trong các giao dịch đã tải. Tải thêm để xem giao dịch cũ hơn.',
                    'Among loaded transactions. Load more to see older ones.',
                  ),
                  key: const Key('credit-filter-partial'),
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                const SizedBox(height: 12),
              ],
            ],
            if (ledger.loaded && items.isEmpty)
              InfoCard(
                children: [
                  Text(
                    history
                        ? copy.text(
                            'Chưa có phiên đã quyết toán.',
                            'No settled charging sessions yet.',
                          )
                        : _ledgerEmptyCopy(filter, ledger.hasNext, copy),
                  ),
                ],
              ),
            for (final (index, item) in items.indexed)
              if (history)
                _HistoryCard(
                  item: item,
                  copy: copy,
                  latest: index == 0,
                  onStatement: switch (item.sessionId) {
                    final id? => () => _openStatement((
                      scope: scope,
                      id: id,
                    ), copy),
                    null => null,
                  },
                )
              else
                _TransactionCard(
                  key: ValueKey('credit-transaction-${item.transactionId}'),
                  item: item,
                  copy: copy,
                ),
            if (ledger.loading)
              LinearProgressIndicator(
                semanticsLabel: copy.text(
                  'Đang tải giao dịch',
                  'Loading transactions',
                ),
              ),
            if (ledger.failed) ...[
              FailureNotice(
                copy.text(
                  'Chưa tải được giao dịch tín dụng.',
                  'Credit transactions are unavailable.',
                ),
              ),
              OutlinedButton(
                key: const Key('retry-credit-ledger'),
                onPressed: ledger.retry,
                child: Text(
                  copy.text('Thử tải lại giao dịch', 'Retry transactions'),
                ),
              ),
            ],
            if (ledger.hasNext && !ledger.failed) ...[
              const SizedBox(height: 12),
              OutlinedButton(
                key: const Key('load-more-credit'),
                onPressed: ledger.loading || ledger.failed
                    ? null
                    : ledger.loadMore,
                child: Text(copy.text('Tải thêm', 'Load more')),
              ),
            ],
            const SizedBox(height: 12),
            OutlinedButton(
              key: const Key('refresh-credit-ledger'),
              onPressed: ledger.refresh,
              child: Text(
                copy.text('Tải lại giao dịch', 'Refresh transactions'),
              ),
            ),
          ],
        );
      },
    );
  }

  void _openStatement(ChargeSessionTarget target, AppCopy copy) {
    if (ref.read(authScopeProvider) != target.scope) return;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (context) => Consumer(
        builder: (context, ref, _) {
          if (ref.watch(authScopeProvider) != target.scope) {
            return const SizedBox.shrink();
          }
          final provider = postedChargeStatementProvider(target);
          final statement = ref.watch(provider);
          final error = statement.error;
          return SafeArea(
            top: false,
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
              child: ChargeStatementCard(
                copy: copy,
                sessionId: target.id,
                onClose: () => Navigator.of(context).pop(),
                statement: statement.isLoading ? null : statement.asData?.value,
                issue: statement.isLoading
                    ? null
                    : error is ChargeSessionException
                    ? error.issue
                    : statement.hasError
                    ? ChargeSessionIssue.retry
                    : null,
                retry: () => ref.invalidate(provider),
              ),
            ),
          );
        },
      ),
    );
  }
}

class _LedgerFilterChoices extends StatelessWidget {
  const _LedgerFilterChoices({
    required this.filter,
    required this.copy,
    required this.onSelect,
  });
  final CreditLedgerFilter filter;
  final AppCopy copy;
  final ValueChanged<CreditLedgerFilter> onSelect;

  @override
  Widget build(BuildContext context) => Wrap(
    spacing: 8,
    runSpacing: 8,
    children: [
      for (final choice in CreditLedgerFilter.values)
        ChoiceChip(
          key: Key('credit-filter-${choice.name}'),
          label: Text(switch (choice) {
            CreditLedgerFilter.all => copy.text('Tất cả', 'All'),
            CreditLedgerFilter.topUps => copy.text('Nạp tiền', 'Top-ups'),
            CreditLedgerFilter.debits => copy.text('Trừ tiền', 'Debits'),
          }),
          selected: filter == choice,
          showCheckmark: true,
          materialTapTargetSize: MaterialTapTargetSize.padded,
          visualDensity: VisualDensity.standard,
          onSelected: (_) => onSelect(choice),
        ),
    ],
  );
}

String _ledgerEmptyCopy(CreditLedgerFilter filter, bool hasNext, AppCopy copy) {
  if (filter == CreditLedgerFilter.all) {
    return copy.text('Chưa có giao dịch.', 'No transactions yet.');
  }
  return hasNext
      ? copy.text(
          'Chưa có giao dịch phù hợp trong các giao dịch đã tải. Tải thêm để xem giao dịch cũ hơn.',
          'No matching transactions among those loaded. Load more to see older ones.',
        )
      : copy.text('Không có giao dịch phù hợp.', 'No matching transactions.');
}

class _BalanceCard extends StatelessWidget {
  const _BalanceCard({
    required this.credit,
    required this.copy,
    required this.onRefresh,
  });

  final AsyncValue<ChargingCredit> credit;
  final AppCopy copy;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) => HeroCard(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        credit.when(
          skipLoadingOnRefresh: false,
          data: (summary) => _BalanceReadout(summary: summary, copy: copy),
          loading: () => LinearProgressIndicator(
            semanticsLabel: copy.text('Đang tải số dư', 'Loading balance'),
          ),
          error: (_, _) => FailureNotice(
            copy.text(
              'Chưa tải được số dư tín dụng.',
              'Credit balance is unavailable.',
            ),
          ),
        ),
        const SizedBox(height: 16),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            FilledButton(
              key: const Key('open-credit-top-up'),
              onPressed: () => context.push('/credit/top-up'),
              child: Text(
                copy.text('Nạp tín dụng', 'Top up credit'),
                textAlign: TextAlign.center,
              ),
            ),
            OutlinedButton(
              key: const Key('refresh-credit-balance'),
              onPressed: credit.isLoading ? null : onRefresh,
              child: Text(
                credit.hasError
                    ? copy.text('Thử tải lại số dư', 'Retry balance')
                    : copy.text('Cập nhật số dư', 'Refresh balance'),
                textAlign: TextAlign.center,
              ),
            ),
          ],
        ),
      ],
    ),
  );
}

class _BalanceReadout extends StatelessWidget {
  const _BalanceReadout({required this.summary, required this.copy});

  final ChargingCredit summary;
  final AppCopy copy;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(
        copy.text('Số dư khả dụng', 'Available balance'),
        style: Theme.of(context).textTheme.labelLarge,
      ),
      const SizedBox(height: 6),
      Text(
        _money(summary.availableVnd, copy),
        style: Theme.of(context).textTheme.headlineLarge?.copyWith(
          color: PowerMeColors.teal,
          fontSize: 36,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
      const SizedBox(height: 10),
      ValueLine(
        copy.text('Số dư', 'Balance'),
        _money(summary.balanceVnd, copy),
      ),
      ValueLine(
        copy.text('Đang giữ cho phiên', 'Held for charging'),
        _money(summary.heldVnd, copy),
        showDivider: false,
      ),
      const SizedBox(height: 8),
      StatusBadge(
        switch (summary.status) {
          CreditStatus.active => copy.text(
            'Tài khoản tín dụng đang hoạt động',
            'Credit account active',
          ),
          CreditStatus.inShortfall => copy.text(
            'Thiếu hụt tín dụng',
            'Credit shortfall',
          ),
          CreditStatus.closed => copy.text('Đã đóng', 'Closed'),
          CreditStatus.none => copy.text(
            'Chưa có tài khoản tín dụng',
            'No credit account yet',
          ),
        },
        color: summary.status == CreditStatus.active
            ? PowerMeColors.teal
            : PowerMeColors.gold,
      ),
      if (summary.unresolvedRfidSessions > 0 ||
          summary.blockingRfidSessions > 0) ...[
        const SizedBox(height: 12),
        Text(
          copy.text(
            'Phiên RFID chưa quyết toán: ${summary.unresolvedRfidSessions}',
            'RFID sessions awaiting settlement: ${summary.unresolvedRfidSessions}',
          ),
          style: Theme.of(context).textTheme.titleSmall,
        ),
        const SizedBox(height: 4),
        Container(
          key: const Key('rfid-settlement-notice'),
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: summary.blockingRfidSessions > 0
                ? Theme.of(context).colorScheme.secondaryContainer
                : PowerMeColors.graphite,
            borderRadius: BorderRadius.circular(PowerMeRadii.tile),
            border: Border.all(
              color: summary.blockingRfidSessions > 0
                  ? PowerMeColors.gold
                  : PowerMeColors.outline,
            ),
          ),
          child: Text(
            summary.blockingRfidSessions > 0
                ? copy.text(
                    'Có ${summary.blockingRfidSessions} phiên RFID chưa quyết toán và chưa có tín dụng được giữ để bảo đảm thanh toán. Bạn chưa thể bắt đầu sạc hoặc hoàn tiền, kể cả khi số dư khả dụng còn dương. Vui lòng chờ quyết toán hoặc liên hệ hỗ trợ.',
                    '${summary.blockingRfidSessions} RFID session(s) are awaiting settlement without credit reserved to cover them. You cannot start charging or request a refund, even with a positive available balance. Please wait for settlement or contact support.',
                  )
                : copy.text(
                    'Các phiên RFID này đang được giữ tín dụng và không tự chặn bắt đầu sạc hoặc hoàn tiền. Hệ thống vẫn kiểm tra các điều kiện khác khi xử lý yêu cầu.',
                    'These RFID sessions have credit held and do not by themselves block charging or refunds. The server still checks all other conditions when processing a request.',
                  ),
          ),
        ),
      ],
    ],
  );
}

class _TransactionCard extends StatelessWidget {
  const _TransactionCard({super.key, required this.item, required this.copy});

  final LedgerEntry item;
  final AppCopy copy;

  @override
  Widget build(BuildContext context) {
    final type = Theme.of(context).textTheme;
    final received = item.amountVnd > 0;
    return InfoCard(
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _LedgerIcon(
              icon: switch (item.kind) {
                LedgerKind.topUp => Icons.account_balance_wallet_outlined,
                LedgerKind.sessionDebit => Icons.ev_station_outlined,
                LedgerKind.refund => Icons.replay,
                LedgerKind.adjustment => Icons.tune,
                LedgerKind.reservationFee => Icons.event_outlined,
              },
              color: received ? PowerMeColors.teal : PowerMeColors.gold,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(_ledgerLabel(item.kind, copy), style: type.titleMedium),
                  Text(ictDateTime(item.createdAt), style: type.bodySmall),
                  if (item.sessionId case final id?)
                    Text(_sessionLabel(id, copy), style: type.bodySmall),
                  const SizedBox(height: 6),
                  Text(
                    _money(item.amountVnd, copy, signed: true),
                    style: type.titleMedium?.copyWith(
                      color: received ? PowerMeColors.teal : PowerMeColors.text,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        if (item.kind == LedgerKind.refund && item.amountVnd < 0)
          Text(
            copy.text(
              'Trừ tín dụng để hoàn về nguồn thanh toán.',
              'Credit debited for return to the payment source.',
            ),
            style: type.bodySmall,
          ),
        if (item.topUpId case final id?)
          OutlinedButton(
            key: Key('open-top-up-$id'),
            onPressed: () => context.push('/credit/top-ups/$id'),
            child: Text(
              copy.text('Xem chi tiết nạp', 'View top-up details'),
              textAlign: TextAlign.center,
            ),
          ),
      ],
    );
  }
}

class _HistoryCard extends StatelessWidget {
  const _HistoryCard({
    required this.item,
    required this.copy,
    required this.latest,
    required this.onStatement,
  });

  final LedgerEntry item;
  final AppCopy copy;
  final bool latest;
  final VoidCallback? onStatement;

  @override
  Widget build(BuildContext context) {
    final type = Theme.of(context).textTheme;
    return InfoCard(
      spacing: 8,
      children: [
        Row(
          children: [
            const _LedgerIcon(
              icon: Icons.bolt_rounded,
              color: PowerMeColors.teal,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                _ledgerLabel(item.kind, copy),
                style: type.titleMedium,
              ),
            ),
          ],
        ),
        Wrap(
          spacing: 8,
          runSpacing: 6,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            StatusBadge(copy.text('Đã quyết toán', 'Settled')),
            if (latest)
              Text(copy.text('Gần nhất', 'Latest'), style: type.bodySmall),
          ],
        ),
        if (item.sessionId case final id?)
          Text(_sessionLabel(id, copy), style: type.bodyMedium),
        Text(ictDateTime(item.createdAt), style: type.bodySmall),
        const Divider(height: 1),
        ValueLine(
          copy.text('Tín dụng đã trừ', 'Credit debited'),
          _money(item.amountVnd, copy, signed: true),
          showDivider: false,
        ),
        if (onStatement != null)
          OutlinedButton(
            onPressed: onStatement,
            child: Text(
              copy.text('Xem bảng kê', 'View statement'),
              textAlign: TextAlign.center,
            ),
          ),
      ],
    );
  }
}

class _LedgerIcon extends StatelessWidget {
  const _LedgerIcon({required this.icon, required this.color});

  final IconData icon;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    width: 36,
    height: 36,
    decoration: BoxDecoration(
      color: color.withValues(alpha: .12),
      borderRadius: BorderRadius.circular(10),
    ),
    child: Icon(icon, color: color, size: 20),
  );
}

String _sessionLabel(String id, AppCopy copy) =>
    copy.text('Mã phiên sạc $id', 'Session ID $id');

String _money(int value, AppCopy copy, {bool signed = false}) =>
    vnd(value, copy: copy, signed: signed);

String _ledgerLabel(LedgerKind kind, AppCopy copy) => switch (kind) {
  LedgerKind.topUp => copy.text('Nạp tín dụng', 'Top-up'),
  LedgerKind.sessionDebit => copy.text(
    'Thanh toán phiên sạc',
    'Charging debit',
  ),
  LedgerKind.refund => copy.text('Hoàn tiền', 'Refund'),
  LedgerKind.adjustment => copy.text('Điều chỉnh', 'Adjustment'),
  LedgerKind.reservationFee => copy.text('Phí giữ chỗ', 'Reservation fee'),
};
