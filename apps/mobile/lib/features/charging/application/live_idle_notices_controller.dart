import 'package:flutter/foundation.dart';
import '../domain/charge_session.dart';
import '../domain/idle_progress.dart';
import '../domain/session_notice.dart';

class LiveIdleNoticesController extends ChangeNotifier {
  LiveIdleNoticesController(
    this.target,
    this.ledger,
    this.memory, {
    required this.isCurrent,
  });

  final ChargeSessionTarget target;
  final SessionNoticeLedger ledger;
  final SessionNoticeMemory memory;
  final bool Function() isCurrent;
  LiveChargeNotice? banner;
  ChargeProgress? _latest;
  int _revision = 0;
  bool _disposed = false;

  Future<void> observe(ChargeProgress progress) async {
    final revision = ++_revision;
    _latest = progress;
    final idle = progress.idle;
    final notices = progress.notices
        .where(
          (notice) =>
              idle?.serverTime == null || !notice.at.isAfter(idle!.serverTime!),
        )
        .toList();
    final existing = banner;
    final candidates = notices
        .where((notice) => _eligible(notice, idle))
        .toList();
    final newest = candidates.isEmpty ? null : candidates.last;
    // Render corrections from the latest response even when the identity is unchanged.
    banner = null;
    if (newest != null && existing != null) {
      final oldIdentity = existing.identity(target.id)?.key ?? existing.key;
      final newIdentity = newest.identity(target.id)?.key ?? newest.key;
      if (newIdentity == oldIdentity) banner = newest;
    }
    if (!_disposed) notifyListeners();
    for (final notice in notices) {
      if (_disposed || revision != _revision || !isCurrent()) return;
      final identity = notice.identity(target.id);
      bool claimed;
      if (identity == null) {
        claimed = memory.claimProgressKey(
          target.scope.principalId,
          target.id,
          notice.key,
        );
      } else {
        try {
          claimed = await ledger.claim(target.scope.principalId, identity);
        } catch (_) {
          // Native storage can be unavailable on web; the shared memory still deduplicates.
          claimed = memory.claimRemote(target.scope.principalId, identity);
        }
      }
      if (_disposed || revision != _revision || !isCurrent()) return;
      if (claimed &&
          identical(notice, newest) &&
          identical(_latest, progress)) {
        banner = notice;
        notifyListeners();
      }
    }
  }

  bool _eligible(LiveChargeNotice notice, IdleProgress? idle) {
    if (_latest?.idleFeeApplies == false &&
        (notice.kind == 'idle_grace_ending' ||
            notice.kind == 'idle_fee_started')) {
      return false;
    }
    if (notice.kind == 'vehicle_paused') {
      return idle?.state == IdleState.waiting;
    }
    if (notice.kind == 'idle_grace_ending') {
      return idle?.state == IdleState.grace &&
          idle?.serverTime != null &&
          idle?.feeStartsAt != null &&
          idle!.serverTime!.isBefore(idle.feeStartsAt!);
    }
    if (notice.kind == 'idle_fee_started') {
      return idle?.state == IdleState.accruing;
    }
    return true;
  }

  void dismiss() {
    banner = null;
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _revision++;
    super.dispose();
  }
}
