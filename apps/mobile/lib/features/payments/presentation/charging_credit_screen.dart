import '../../../core/domain/history_month.dart';
import '../../../core/widgets/history_filter_page.dart';
import '../../auth/domain/auth_scope.dart';
import '../../../core/widgets/history_transaction_row.dart';
import 'package:flutter/services.dart';
import '../../../core/widgets/history_month_selector.dart';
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
  bool _filterOpen = false;
  AuthScope? _draftScope;
  CreditLedgerFilter _draftFilter = CreditLedgerFilter.all;
  HistoryMonth? _draftMonth;
  @override
  Widget build(BuildContext context) {
    final copy = AppCopy(ref.watch(profileControllerProvider).profile.language);
    final history = widget.historyOnly;
    final scope = ref.watch(authScopeProvider);
    if (_draftScope != scope) {
      _filterOpen = false;
      _draftScope = null;
      _draftFilter = CreditLedgerFilter.all;
      _draftMonth = null;
    }
    final credit = history ? null : ref.watch(chargingCreditProvider);
    final controller = ref.watch(creditTransactionsControllerProvider);
    final filter = history
        ? CreditLedgerFilter.all
        : ref.watch(creditLedgerFilterProvider);
    final month = history ? null : ref.watch(creditHistoryMonthProvider);
    return VisibleRows(
      controller: controller,
      builder: (context, ledger) {
        final items = history
            ? ledger.items.sessionDebits.toList()
            : ledger.items.forFilter(filter).inMonth(month).toList();
        if (!history && _filterOpen) {
          return HistoryFilterPage(
            copy: copy,
            onBack: () => setState(() => _filterOpen = false),
            onReset: () => setState(() {
              _draftFilter = CreditLedgerFilter.all;
              _draftMonth = null;
            }),
            onApply: () {
              if (!mounted ||
                  ref.read(authScopeProvider) != scope ||
                  _draftScope != scope) {
                return;
              }
              ref
                  .read(creditLedgerFilterProvider.notifier)
                  .select(_draftFilter);
              ref.read(creditHistoryMonthProvider.notifier).select(_draftMonth);
              setState(() => _filterOpen = false);
            },
            children: [
              InfoCard(
                children: [
                  Text(
                    copy.text('Thời gian', 'Time'),
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  HistoryMonthSelector(
                    value: _draftMonth,
                    copy: copy,
                    onChanged: (value) => setState(() => _draftMonth = value),
                  ),
                ],
              ),
              InfoCard(
                children: [
                  Text(
                    copy.text('Loại giao dịch', 'Transaction type'),
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  _LedgerFilterChoices(
                    filter: _draftFilter,
                    copy: copy,
                    onSelect: (value) => setState(() => _draftFilter = value),
                  ),
                ],
              ),
              Text(
                copy.text(
                  'Chỉ lọc các giao dịch đã tải. Tải thêm trong danh sách để xem giao dịch cũ hơn.',
                  'Filters apply to loaded transactions only. Load more in the list to see older transactions.',
                ),
              ),
            ],
          );
        }
        return FlowPage(
          key: PageStorageKey(('credit-ledger', scope, history)),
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
              Row(
                children: [
                  Expanded(
                    child: Text(
                      copy.text('Giao dịch tín dụng', 'Credit transactions'),
                      style: Theme.of(context).textTheme.titleLarge,
                    ),
                  ),
                  IconButton(
                    key: const Key('open-credit-filters'),
                    tooltip: copy.text('Bộ lọc', 'Filters'),
                    icon: const Icon(Icons.tune),
                    onPressed: () => setState(() {
                      _draftScope = scope;
                      _draftFilter = filter;
                      _draftMonth = month;
                      _filterOpen = true;
                    }),
                  ),
                ],
              ),
              const SizedBox(height: 12),
            ],
            if (!history) ...[
              Text(
                '${_filterLabel(filter, copy)} · ${month == null ? copy.text("Tất cả tháng", "All months") : "${month.month}/${month.year}"}',
                key: const Key('credit-filter-summary'),
              ),
              const SizedBox(height: 12),
              if ((filter != CreditLedgerFilter.all || month != null) &&
                  ledger.hasNext) ...[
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
                        : _ledgerEmptyCopy(
                            filter,
                            ledger.hasNext,
                            copy,
                            monthFiltered: month != null,
                          ),
                  ),
                ],
              ),
            for (final (index, item) in items.indexed) ...[
              if (beginsHistoryMonth(items, index, (entry) => entry.createdAt))
                HistoryMonthHeading(at: item.createdAt, copy: copy),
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
                  onDetail: () => _openLedgerEntry(item, copy, scope),
                ),
            ],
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

  void _openLedgerEntry(LedgerEntry item, AppCopy copy, AuthScope scope) {
    if (!mounted || !identical(ref.read(authScopeProvider), scope)) return;
    if (scope == signedOutScope) return;
    final number = item.reservationNumber;
    if (item.kind == LedgerKind.reservationFee &&
        number != null &&
        number >= 1 &&
        number <= 2147483647) {
      context.push('/bookings/$number');
      return;
    }
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (context) => Consumer(
        builder: (context, ref, _) {
          if (!identical(ref.watch(authScopeProvider), scope) ||
              scope == signedOutScope) {
            return const SizedBox.shrink();
          }
          return SafeArea(
            top: false,
            child: SingleChildScrollView(
              padding: EdgeInsets.fromLTRB(
                20,
                20,
                20,
                20 + MediaQuery.viewInsetsOf(context).bottom,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Text(
                      _money(item.amountVnd, copy, signed: true),
                      softWrap: false,
                      style: Theme.of(context).textTheme.headlineLarge,
                    ),
                  ),
                  Text(copy.text('Đã ghi nhận', 'Posted')),
                  if (item.kind == LedgerKind.refund && item.amountVnd < 0)
                    Text(
                      copy.text(
                        'Trừ tín dụng để hoàn về nguồn thanh toán.',
                        'Credit debited for return to the payment source.',
                      ),
                    ),
                  ValueLine(
                    copy.text('Loại giao dịch', 'Transaction type'),
                    _ledgerLabel(
                      item.kind,
                      copy,
                      adjustmentReason: item.adjustmentReason,
                    ),
                  ),
                  ValueLine(
                    copy.text('Ngày ghi nhận', 'Posted date'),
                    ictDateTime(item.createdAt),
                  ),
                  ValueLine(
                    copy.text('Mã giao dịch', 'Transaction ID'),
                    item.transactionId,
                  ),
                  TextButton.icon(
                    onPressed: () => Clipboard.setData(
                      ClipboardData(text: item.transactionId),
                    ),
                    icon: const Icon(Icons.copy),
                    label: Text(copy.text('Sao chép mã', 'Copy ID')),
                  ),
                  if (item.topUpId case final id?)
                    OutlinedButton(
                      onPressed: () {
                        if (!mounted ||
                            !identical(ref.read(authScopeProvider), scope)) {
                          return;
                        }
                        Navigator.of(context).pop();
                        this.context.push('/credit/top-ups/$id');
                      },
                      child: Text(
                        copy.text('Xem chi tiết nạp', 'View top-up details'),
                      ),
                    ),
                  if (item.sessionId case final id?)
                    OutlinedButton(
                      onPressed: () {
                        if (!mounted ||
                            !identical(ref.read(authScopeProvider), scope)) {
                          return;
                        }
                        Navigator.of(context).pop();
                        _openStatement((scope: scope, id: id), copy);
                      },
                      child: Text(copy.text('Xem bảng kê', 'View statement')),
                    ),
                ],
              ),
            ),
          );
        },
      ),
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
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final scaler = MediaQuery.textScalerOf(context);
      final columns = scaler.scale(14) > 20 || constraints.maxWidth < 240
          ? 1
          : 2;
      final width = (constraints.maxWidth - 8 * (columns - 1)) / columns;
      final style = Theme.of(context).textTheme.labelLarge!;
      var height = width.clamp(112.0, 152.0).toDouble();
      for (final choice in CreditLedgerFilter.values) {
        final label = TextPainter(
          text: TextSpan(text: _filterLabel(choice, copy), style: style),
          textDirection: Directionality.of(context),
          textScaler: scaler,
        )..layout(maxWidth: width - 24);
        if (label.height + 56 > height) height = label.height + 56;
        label.dispose();
      }
      return GridView.count(
        crossAxisCount: columns,
        mainAxisSpacing: 8,
        crossAxisSpacing: 8,
        mainAxisExtent: height,
        shrinkWrap: true,
        primary: false,
        physics: const NeverScrollableScrollPhysics(),
        padding: EdgeInsets.zero,
        children: [
          for (final choice in CreditLedgerFilter.values)
            Semantics(
              key: Key('credit-filter-${choice.name}'),
              selected: filter == choice,
              inMutuallyExclusiveGroup: true,
              button: true,
              child: Material(
                color: filter == choice
                    ? PowerMeColors.teal.withValues(alpha: .12)
                    : PowerMeColors.graphite,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                  side: BorderSide(
                    color: filter == choice
                        ? PowerMeColors.teal
                        : PowerMeColors.muted.withValues(alpha: .4),
                  ),
                ),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: () => onSelect(choice),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(
                          filter == choice
                              ? Icons.check_rounded
                              : switch (choice) {
                                  CreditLedgerFilter.all =>
                                    Icons.grid_view_rounded,
                                  CreditLedgerFilter.topUps =>
                                    Icons.add_circle_outline,
                                  CreditLedgerFilter.debits =>
                                    Icons.remove_circle_outline,
                                  CreditLedgerFilter.refunds => Icons.replay,
                                  CreditLedgerFilter.adjustments => Icons.tune,
                                  CreditLedgerFilter.reservationFees =>
                                    Icons.event_available_outlined,
                                },
                          color: filter == choice ? PowerMeColors.teal : null,
                        ),
                        const SizedBox(height: 8),
                        Text(
                          _filterLabel(choice, copy),
                          textAlign: TextAlign.center,
                          style: style.copyWith(
                            color: filter == choice ? PowerMeColors.teal : null,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
        ],
      );
    },
  );
}

String _ledgerEmptyCopy(
  CreditLedgerFilter filter,
  bool hasNext,
  AppCopy copy, {
  bool monthFiltered = false,
}) {
  if (filter == CreditLedgerFilter.all && !monthFiltered) {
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
  const _TransactionCard({
    super.key,
    required this.item,
    required this.copy,
    required this.onDetail,
  });
  final VoidCallback onDetail;

  final LedgerEntry item;
  final AppCopy copy;

  @override
  Widget build(BuildContext context) => HistoryTransactionRow(
    title: _ledgerLabel(
      item.kind,
      copy,
      adjustmentReason: item.adjustmentReason,
    ),
    subtitle: compactHistoryTime(item.createdAt),
    amount: _money(item.amountVnd, copy, signed: true),
    incoming: item.amountVnd > 0,
    icon: switch (item.kind) {
      LedgerKind.topUp => Icons.account_balance_wallet_outlined,
      LedgerKind.sessionDebit => Icons.ev_station_outlined,
      LedgerKind.refund => Icons.replay,
      LedgerKind.adjustment => Icons.tune,
      LedgerKind.reservationFee => Icons.event_outlined,
      LedgerKind.idleFee => Icons.timer_outlined,
      LedgerKind.subscriptionFee => Icons.card_membership_outlined,
      LedgerKind.other => Icons.receipt_long_outlined,
    },
    onTap: onDetail,
  );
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
                _ledgerLabel(
                  item.kind,
                  copy,
                  adjustmentReason: item.adjustmentReason,
                ),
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
        Text(compactHistoryTime(item.createdAt), style: type.bodySmall),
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

String _ledgerLabel(
  LedgerKind kind,
  AppCopy copy, {
  LedgerAdjustmentReason adjustmentReason = LedgerAdjustmentReason.other,
}) => switch (kind) {
  LedgerKind.topUp => copy.text('Nạp tín dụng', 'Top-up'),
  LedgerKind.sessionDebit => copy.text(
    'Thanh toán phiên sạc',
    'Charging debit',
  ),
  LedgerKind.refund => copy.text('Hoàn tiền', 'Refund'),
  LedgerKind.adjustment
      when adjustmentReason == LedgerAdjustmentReason.manual =>
    copy.text('Điều chỉnh từ CSKH', 'Customer support adjustment'),
  LedgerKind.adjustment => copy.text('Điều chỉnh', 'Adjustment'),
  LedgerKind.reservationFee => copy.text('Phí giữ chỗ', 'Reservation fee'),
  LedgerKind.idleFee => copy.text('Phí chiếm chỗ', 'Idle fee'),
  LedgerKind.subscriptionFee => copy.text(
    'Phí gói thành viên',
    'Membership fee',
  ),
  LedgerKind.other => copy.text('Giao dịch khác', 'Other transaction'),
};

String _filterLabel(CreditLedgerFilter choice, AppCopy copy) =>
    switch (choice) {
      CreditLedgerFilter.all => copy.text('Tất cả', 'All'),
      CreditLedgerFilter.topUps => copy.text('Nạp tiền', 'Top-ups'),
      CreditLedgerFilter.debits => copy.text('Trừ tiền', 'Debits'),
      CreditLedgerFilter.refunds => copy.text('Hoàn tiền', 'Refunds'),
      CreditLedgerFilter.adjustments => copy.text('Điều chỉnh', 'Adjustments'),
      CreditLedgerFilter.reservationFees => copy.text(
        'Phí đặt chỗ',
        'Reservation fees',
      ),
    };
