enum SessionNoticeKind {
  targetSocReached('target_soc_reached'),
  chargingEnded('charging_ended'),
  idleGraceEnding('idle_grace_ending'),
  idleFeeStarted('idle_fee_started');

  const SessionNoticeKind(this.wire);
  final String wire;
}

class SessionNotice {
  const SessionNotice({
    required this.sessionId,
    required this.kind,
    required this.noticeKey,
    this.episodeAt,
  });
  final String sessionId, noticeKey;
  final SessionNoticeKind kind;
  final DateTime? episodeAt;
  String get key => episodeAt == null
      ? noticeKey
      : '${kind.wire}@${episodeAt!.toIso8601String()}';
}

// Only routing/dedup fields are retained; notification text and extra data are ignored.
SessionNotice? decodeSessionNotice(Map<String, dynamic> data) {
  final id = data['session_id'],
      rawKind = data['kind'],
      notice = data['notice_key'];
  if (id is! String ||
      !RegExp(r'^[1-9][0-9]{0,18}$').hasMatch(id) ||
      (id.length == 19 && id.compareTo('9223372036854775807') > 0)) {
    return null;
  }
  SessionNoticeKind? kind;
  for (final candidate in SessionNoticeKind.values) {
    if (candidate.wire == rawKind) kind = candidate;
  }
  if (kind == null ||
      notice is! String ||
      notice.length > 100 ||
      !notice.startsWith('${kind.wire}@') ||
      noticeTimestamp(notice.substring(kind.wire.length + 1)) == null) {
    return null;
  }
  return SessionNotice(
    sessionId: id,
    kind: kind,
    noticeKey: notice,
    episodeAt: noticeTimestamp(data['episode_at']),
  );
}

DateTime? noticeTimestamp(Object? value) {
  if (value is! String ||
      !RegExp(
        r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$',
      ).hasMatch(value)) {
    return null;
  }
  final date = DateTime.tryParse(value);
  if (date == null ||
      date.toIso8601String().substring(0, 19) != value.substring(0, 19)) {
    return null;
  }
  return date;
}

abstract interface class SessionNoticeLedger {
  Future<bool> claim(String account, SessionNotice notice);
}

class SessionNoticeMemory {
  final _seen = <String>{},
      _legacy = <String>{},
      _remoteCompletion = <String>{};
  bool claimLocal(String account, String session) =>
      _legacy.add('$account/$session');
  bool claimProgressKey(String account, String session, String key) =>
      _seen.add('$account/$session/$key');
  bool claimRemote(String account, SessionNotice notice) {
    final session = '$account/${notice.sessionId}';
    final primary = '$session/${notice.key}',
        alias = '$session/${notice.noticeKey}';
    final duplicate = _seen.contains(primary) || _seen.contains(alias);
    _seen.addAll([primary, alias]);
    if (duplicate) return false;
    if (notice.kind != SessionNoticeKind.chargingEnded) return true;
    final firstRemote = _remoteCompletion.add(session);
    final firstCompletion = _legacy.add(session);
    return !firstRemote || firstCompletion;
  }
}
