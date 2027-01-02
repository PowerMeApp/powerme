import 'session_notice.dart';

enum IdleState { none, waiting, grace, accruing, closed, finalFee, unknown }

class IdleProgress {
  const IdleProgress({
    required this.state,
    this.serverTime,
    this.provisional,
    this.countsFrom,
    this.feeStartsAt,
    this.minutes,
    this.amountVnd,
    this.rateVndPerMinute,
    this.nextRateAt,
    this.nextRateVndPerMinute,
    this.capVnd,
    this.capAt,
    this.endedAt,
  });

  final IdleState state;
  final DateTime? serverTime,
      countsFrom,
      feeStartsAt,
      nextRateAt,
      capAt,
      endedAt;
  final bool? provisional;
  final int? minutes, amountVnd, rateVndPerMinute, nextRateVndPerMinute, capVnd;

  bool get needsPolling => const {
    IdleState.waiting,
    IdleState.grace,
    IdleState.accruing,
  }.contains(state);
  bool get awaitingFinalization => state == IdleState.closed;
  Duration? remaining(Duration sinceResponse) {
    final deadline = state == IdleState.waiting ? countsFrom : feeStartsAt;
    if (serverTime == null ||
        deadline == null ||
        (state != IdleState.waiting && state != IdleState.grace)) {
      return null;
    }
    final value = deadline.difference(serverTime!) - sinceResponse;
    return value.isNegative ? Duration.zero : value;
  }

  int? get graceMinutes {
    if (feeStartsAt == null ||
        countsFrom == null ||
        feeStartsAt!.isBefore(countsFrom!)) {
      return null;
    }
    return feeStartsAt!.difference(countsFrom!).inMinutes;
  }
}

class LiveChargeNotice {
  const LiveChargeNotice({
    required this.key,
    required this.kind,
    required this.at,
    this.episodeAt,
    this.idleFeeApplies,
    this.rateVndPerMinute,
  });
  final String key, kind;
  final DateTime at;
  final DateTime? episodeAt;
  final bool? idleFeeApplies;
  final int? rateVndPerMinute;

  SessionNotice? identity(String session) {
    for (final candidate in SessionNoticeKind.values) {
      if (candidate.wire == kind) {
        return SessionNotice(
          sessionId: session,
          kind: candidate,
          noticeKey: key,
          episodeAt: episodeAt,
        );
      }
    }
    return null;
  }
}
