import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/widgets/driver_task_page.dart';
import '../../../core/widgets/flow_page.dart';
import '../application/account_closure_controller.dart';
import '../application/profile_controller.dart';
import '../domain/account_closure.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/auth_scope.dart';

class AccountClosureScreen extends ConsumerStatefulWidget {
  const AccountClosureScreen({super.key});
  @override
  ConsumerState<AccountClosureScreen> createState() =>
      _AccountClosureScreenState();
}

class _AccountClosureScreenState extends ConsumerState<AccountClosureScreen> {
  late AccountClosureController _controller;
  late AuthScope _scope;
  bool _confirming = false;
  @override
  void initState() {
    super.initState();
    _controller = ref.read(accountClosureProvider.notifier);
    _scope = ref.read(authScopeProvider);
    Future.microtask(() {
      if (mounted && ref.read(accountClosureProvider).issue == null) {
        _controller.refresh();
      }
    });
  }

  @override
  void dispose() {
    // Riverpod updates must follow route teardown, never a widget build.
    Future.microtask(() => _controller.leave(_scope));
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(accountClosureProvider);
    final copy = AppCopy(ref.watch(profileControllerProvider).profile.language);
    final p = state.preview;
    final blockers = state.issue == ClosureIssue.blocked
        ? state.blockers
        : p?.blockers ?? const <ClosureBlocker>[];
    final blocked = blockers.isNotEmpty || (p != null && p.balanceVnd < 0);
    return PopScope(
      canPop: !state.busy,
      child: DriverTaskPage(
        backTooltip: copy.back,
        onBack: () {
          if (!state.busy) {
            context.canPop() ? context.pop() : context.go('/profile');
          }
        },
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DriverTaskHeading(
              copy.text('Đóng tài khoản', 'Close account'),
              icon: Icons.person_off_outlined,
            ),
            const SizedBox(height: 16),
            Text(
              copy.text(
                'Tài khoản sẽ bị khóa đăng nhập, thẻ RFID liên kết bị khóa và điểm còn lại bị hủy.',
                'Signing in and linked RFID cards will be blocked. Remaining points will be forfeited.',
              ),
            ),
            const SizedBox(height: 16),
            if (state.loading) ...[
              const LinearProgressIndicator(),
              Text(
                copy.text(
                  'Đang tải thông tin đóng tài khoản…',
                  'Loading closure preview…',
                ),
              ),
            ],
            if (p != null)
              InfoCard(
                children: [
                  ValueLine(
                    copy.text('Số dư', 'Balance'),
                    vnd(p.balanceVnd, copy: copy),
                  ),
                  ValueLine(
                    copy.text(
                      'Có thể hoàn về nguồn thanh toán',
                      'Refundable to original payment source',
                    ),
                    vnd(p.refundableVnd, copy: copy),
                  ),
                  ValueLine(
                    copy.text(
                      'Phần không hoàn được',
                      'Non-refundable remainder',
                    ),
                    vnd(p.nonRefundableVnd, copy: copy),
                  ),
                  ValueLine(
                    copy.text('Điểm sẽ bị hủy', 'Points forfeited'),
                    '${p.pointsForfeited}',
                    showDivider: false,
                  ),
                ],
              ),
            if (blocked)
              Semantics(
                liveRegion: true,
                child: InfoCard(
                  children: [
                    Text(
                      copy.text(
                        'Chưa thể đóng tài khoản',
                        'Account closure blocked',
                      ),
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                    if (p != null &&
                        p.balanceVnd < 0 &&
                        !blockers.any((b) => b.code == 'negative_balance'))
                      Text(_blockerText('negative_balance', copy)),
                    for (final blocker in blockers)
                      Text(_blockerText(blocker.code, copy)),
                  ],
                ),
              ),
            if (state.issue == ClosureIssue.previewFailed)
              Text(
                copy.text(
                  'Chưa tải được thông tin. Hãy thử lại để xem số tiền và điều kiện đóng tài khoản.',
                  'Preview unavailable. Retry to see amounts and closure conditions.',
                ),
              ),
            if (state.issue == ClosureIssue.unknown)
              Semantics(liveRegion: true, child: Text(_unknownText(copy))),
            if (state.issue == ClosureIssue.blocked)
              Text(
                copy.text(
                  'Điều kiện đã thay đổi. Tải lại thông tin trước khi xác nhận mới.',
                  'Conditions changed. Refresh the preview before a new confirmation.',
                ),
              ),
            if (p != null && !blocked && state.issue == null) ...[
              Text(
                copy.text(
                  'Mặc định: yêu cầu hoàn phần có thể hoàn về nguồn thanh toán. CSKH xử lý yêu cầu hoàn tiền.',
                  'Default: request the refundable amount to the original payment source. Customer service handles the refund.',
                ),
              ),
              CheckboxListTile(
                key: const Key('closure-waive'),
                contentPadding: EdgeInsets.zero,
                value: state.waive,
                onChanged: state.busy
                    ? null
                    : (value) => _controller.chooseWaive(value ?? false),
                title: Text(
                  copy.text(
                    'Từ bỏ ${vnd(p.waivedVnd, copy: copy)}, không yêu cầu hoàn',
                    'Waive ${vnd(p.waivedVnd, copy: copy)} without a refund',
                  ),
                ),
              ),
              if (state.waive && p.balanceVnd > 0)
                CheckboxListTile(
                  key: const Key('closure-waive-consent'),
                  contentPadding: EdgeInsets.zero,
                  value: state.consent,
                  onChanged: state.busy
                      ? null
                      : (value) => _controller.consent(value ?? false),
                  title: Text(
                    copy.text(
                      'Tôi hiểu ${vnd(p.waivedVnd, copy: copy)} sẽ không được hoàn sau khi đóng tài khoản.',
                      'I understand ${vnd(p.waivedVnd, copy: copy)} will not be refunded after closing my account.',
                    ),
                  ),
                ),
            ],
            const SizedBox(height: 16),
            FilledButton(
              key: const Key('closure-continue'),
              style: FilledButton.styleFrom(
                backgroundColor: Theme.of(context).colorScheme.error,
                minimumSize: const Size(48, 48),
              ),
              onPressed: !state.canConfirm || _confirming
                  ? null
                  : () => _confirm(copy, p!),
              child: Text(
                state.busy
                    ? copy.text('Đang đóng tài khoản…', 'Closing account…')
                    : copy.text(
                        'Tiếp tục đóng tài khoản',
                        'Continue closing account',
                      ),
              ),
            ),
            const SizedBox(height: 8),
            OutlinedButton(
              key: const Key('closure-refresh'),
              style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48)),
              onPressed: state.busy || state.loading
                  ? null
                  : _controller.refresh,
              child: Text(copy.text('Tải lại thông tin', 'Refresh preview')),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _confirm(AppCopy copy, ClosurePreview preview) async {
    setState(() => _confirming = true);
    final state = ref.read(accountClosureProvider);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        scrollable: true,
        title: Text(
          copy.text('Đóng tài khoản vĩnh viễn?', 'Permanently close account?'),
        ),
        content: Text(
          state.waive
              ? copy.text(
                  'Bạn sẽ từ bỏ ${vnd(preview.waivedVnd, copy: copy)} và mất quyền đăng nhập. Điểm sẽ bị hủy.',
                  'You will forfeit ${vnd(preview.waivedVnd, copy: copy)} and lose access. Points will be forfeited.',
                )
              : copy.text(
                  'Yêu cầu hoàn ${vnd(preview.refundableVnd, copy: copy)}; phần không hoàn được ${vnd(preview.nonRefundableVnd, copy: copy)}. Bạn sẽ mất quyền đăng nhập và điểm còn lại.',
                  'Request a refund of ${vnd(preview.refundableVnd, copy: copy)}; non-refundable remainder ${vnd(preview.nonRefundableVnd, copy: copy)}. You will lose access and remaining points.',
                ),
        ),
        actions: [
          TextButton(
            key: const Key('closure-cancel'),
            onPressed: () => Navigator.pop(dialog, false),
            child: Text(copy.text('Giữ tài khoản', 'Keep account')),
          ),
          TextButton(
            key: const Key('closure-confirm'),
            style: TextButton.styleFrom(
              foregroundColor: Theme.of(context).colorScheme.error,
            ),
            onPressed: () => Navigator.pop(dialog, true),
            child: Text(copy.text('Đóng tài khoản', 'Close account')),
          ),
        ],
      ),
    );
    if (!mounted) return;
    setState(() => _confirming = false);
    if (confirmed == true) await _controller.close(preview, copy.language);
  }
}

String _unknownText(AppCopy copy) => copy.text(
  'Chưa xác định tài khoản đã đóng hay chưa. Không gửi lại yêu cầu tự động. Tải lại thông tin để kiểm tra; nếu không đăng nhập được, liên hệ CSKH PowerMe.',
  'Account closure could not be confirmed. The request will not be resent automatically. Refresh the preview to check; contact PowerMe support if you cannot sign in.',
);

String _blockerText(String code, AppCopy copy) => switch (code) {
  'negative_balance' => copy.text(
    'Số dư âm: cần nạp bù trước khi đóng.',
    'Negative balance: top up the shortfall before closing.',
  ),
  'top_up_pending' => copy.text(
    'Có lần nạp đang chờ thanh toán.',
    'A top-up is awaiting payment.',
  ),
  'session_unsettled' => copy.text(
    'Có phiên sạc hoặc lệnh sạc chưa kết thúc, hoặc phiên chưa tất toán (app/RFID).',
    'An app/RFID session or charging command is unfinished, or a session is unsettled.',
  ),
  'connector_not_released' => copy.text(
    'Súng sạc của phiên gần đây chưa rút khỏi xe. Rút súng rồi thử lại sau ít phút.',
    'The charging gun of a recent session is still plugged in. Unplug it and try again in a few minutes.',
  ),
  'refund_open' => copy.text(
    'Có yêu cầu hoàn tiền chưa hoàn tất. Vui lòng liên hệ CSKH.',
    'A refund request is unfinished. Please contact support.',
  ),
  'rfid_hold' => copy.text(
    'Thẻ RFID đang giữ tiền hoặc đang gửi lệnh dừng.',
    'An RFID card has a credit hold or a stop command in progress.',
  ),
  _ => copy.text(
    'Có điều kiện chặn chưa xác định. Vui lòng liên hệ CSKH.',
    'An unrecognized condition prevents closure. Please contact support.',
  ),
};

class AccountClosureOutcomeScreen extends ConsumerWidget {
  const AccountClosureOutcomeScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final outcome = ref.watch(closureOutcomeProvider);
    if (outcome == null) return const SizedBox.shrink();
    final copy = AppCopy(outcome.language);
    final result = outcome.result;
    return FlowPage(
      title: copy.text('Tài khoản', 'Account'),
      showBack: false,
      children: [
        Semantics(
          liveRegion: true,
          child: Text(
            result == null
                ? _unknownText(copy)
                : copy.text('Tài khoản đã đóng.', 'Your account is closed.'),
          ),
        ),
        if (result != null) ...[
          const SizedBox(height: 16),
          InfoCard(
            children: [
              SelectableText(
                copy.text(
                  'Mã hỗ trợ: ${result.closureRef}',
                  'Support reference: ${result.closureRef}',
                ),
              ),
              OutlinedButton.icon(
                key: const Key('copy-closure-reference'),
                onPressed: () async {
                  var copied = true;
                  try {
                    await Clipboard.setData(
                      ClipboardData(text: result.closureRef),
                    );
                  } on PlatformException {
                    copied = false;
                  }
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(
                      content: Text(
                        copied
                            ? copy.text(
                                'Đã sao chép mã hỗ trợ',
                                'Support reference copied',
                              )
                            : copy.text(
                                'Chưa sao chép được. Hãy nhấn giữ mã để sao chép.',
                                'Could not copy. Touch and hold the reference to copy it.',
                              ),
                      ),
                    ),
                  );
                },
                icon: const Icon(Icons.copy_outlined),
                label: Text(
                  copy.text('Sao chép mã hỗ trợ', 'Copy support reference'),
                ),
              ),
              ValueLine(
                copy.text(
                  'Yêu cầu hoàn về nguồn thanh toán',
                  'Refund requested to original payment source',
                ),
                vnd(result.refundTotalVnd, copy: copy),
              ),
              ValueLine(
                copy.text('Phần không hoàn được', 'Non-refundable remainder'),
                vnd(result.nonRefundableVnd, copy: copy),
              ),
              ValueLine(
                copy.text('Đã từ bỏ', 'Waived'),
                vnd(result.waivedVnd, copy: copy),
              ),
              ValueLine(
                copy.text('Điểm đã hủy', 'Points forfeited'),
                '${result.pointsForfeited}',
                showDivider: false,
              ),
              if (result.refundIds.isNotEmpty)
                SelectableText(
                  copy.text(
                    'Mã yêu cầu hoàn: ${result.refundIds.join(', ')}',
                    'Refund request IDs: ${result.refundIds.join(', ')}',
                  ),
                ),
            ],
          ),
          Text(
            copy.text(
              'Hãy lưu mã hỗ trợ để liên hệ CSKH. Yêu cầu hoàn tiền chưa xác nhận tiền đã về ngân hàng.',
              'Save the support reference. A refund request does not confirm that money has reached your bank.',
            ),
          ),
        ],
        const SizedBox(height: 16),
        FilledButton(
          key: const Key('closure-login'),
          onPressed: () {
            ref.read(closureOutcomeProvider.notifier).clear();
            context.go('/login');
          },
          child: Text(copy.text('Về đăng nhập', 'Go to sign in')),
        ),
      ],
    );
  }
}
