import '../../auth/domain/auth_scope.dart';

class ClosureBlocker {
  const ClosureBlocker(this.code);
  final String code;
}

class ClosurePreview {
  const ClosurePreview({
    required this.balanceVnd,
    required this.refundableVnd,
    required this.nonRefundableVnd,
    required this.waivedVnd,
    required this.pointsForfeited,
    required this.blockers,
  });
  final int balanceVnd;
  final int refundableVnd;
  final int nonRefundableVnd;
  final int waivedVnd;
  final int pointsForfeited;
  final List<ClosureBlocker> blockers;
  bool get canClose => balanceVnd >= 0 && blockers.isEmpty;
}

class ClosureResult {
  const ClosureResult({
    required this.closureRef,
    required this.refundIds,
    required this.refundTotalVnd,
    required this.nonRefundableVnd,
    required this.waivedVnd,
    required this.pointsForfeited,
  });
  final String closureRef;
  final List<String> refundIds;
  final int refundTotalVnd;
  final int nonRefundableVnd;
  final int waivedVnd;
  final int pointsForfeited;
}

class ClosureRead<T> {
  const ClosureRead(this.result, this.cancel);
  final Future<T> result;
  final void Function() cancel;
}

abstract interface class AccountClosureRepository {
  ClosureRead<ClosurePreview> preview(AuthScope scope);
  ClosureRead<ClosureResult> close(
    AuthScope scope, {
    required bool waiveBalance,
  });
}

class ClosureException implements Exception {
  const ClosureException({this.unknown = false});
  final bool unknown;
}

class ClosureBlocked extends ClosureException {
  const ClosureBlocked(this.blockers);
  final List<ClosureBlocker> blockers;
}
