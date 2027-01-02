import '../domain/idle_progress.dart';
import '../domain/session_notice.dart';

IdleProgress? decodeIdleProgress(Object? raw) {
  if (raw == null) return null;
  final data = raw is Map<String, dynamic> ? raw : <String, dynamic>{};
  return IdleProgress(
    state: switch (data['state']) {
      'none' => IdleState.none,
      'waiting' => IdleState.waiting,
      'grace' => IdleState.grace,
      'accruing' => IdleState.accruing,
      'closed' => IdleState.closed,
      'final' => IdleState.finalFee,
      _ => IdleState.unknown,
    },
    serverTime: noticeTimestamp(data['server_time']),
    provisional: data['provisional'] is bool
        ? data['provisional'] as bool
        : null,
    countsFrom: noticeTimestamp(data['counts_from']),
    feeStartsAt: noticeTimestamp(data['fee_starts_at']),
    minutes: _integer(data['minutes']),
    amountVnd: _integer(data['amount_vnd']),
    rateVndPerMinute: _integer(data['rate_vnd_per_minute']),
    nextRateAt: noticeTimestamp(data['next_rate_at']),
    nextRateVndPerMinute: _integer(data['next_rate_vnd_per_minute']),
    capVnd: _integer(data['cap_vnd']),
    capAt: noticeTimestamp(data['cap_at']),
    endedAt: noticeTimestamp(data['ended_at']),
  );
}

List<LiveChargeNotice> decodeLiveChargeNotices(Object? raw) {
  if (raw is! List) return const [];
  final result = <LiveChargeNotice>[];
  for (final item in raw) {
    if (item is! Map<String, dynamic>) continue;
    final key = item['key'], kind = item['kind'];
    final at = noticeTimestamp(item['at']);
    if (key is! String ||
        kind is! String ||
        at == null ||
        key.length > 100 ||
        !key.startsWith('$kind@') ||
        noticeTimestamp(key.substring(kind.length + 1)) == null ||
        !const {
          'vehicle_paused',
          'target_soc_reached',
          'charging_ended',
          'idle_grace_ending',
          'idle_fee_started',
        }.contains(kind)) {
      continue;
    }
    result.add(
      LiveChargeNotice(
        key: key,
        kind: kind,
        at: at,
        episodeAt: noticeTimestamp(item['episode_at']),
        idleFeeApplies: item['idle_fee_applies'] is bool
            ? item['idle_fee_applies'] as bool
            : null,
        rateVndPerMinute: _integer(item['rate_vnd_per_minute']),
      ),
    );
  }
  result.sort((a, b) => a.at.compareTo(b.at));
  return List.unmodifiable(result);
}

int? _integer(Object? value) =>
    value is int && value >= 0 && value <= 9007199254740991 ? value : null;
