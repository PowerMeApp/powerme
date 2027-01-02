import 'package:driver_app/features/charging/data/idle_progress_json.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/charging/domain/idle_progress.dart';
import 'package:driver_app/features/charging/domain/session_notice.dart';

class FixtureNoticeLedger implements SessionNoticeLedger {
  final memory = SessionNoticeMemory();
  @override
  Future<bool> claim(String account, SessionNotice notice) async =>
      memory.claimRemote(account, notice);
}

Map<String, dynamic> idleJson({
  String state = 'grace',
  String time = '02:35:00',
  bool provisional = true,
}) => {
  'state': state,
  'server_time': '2026-12-10T${time}Z',
  'provisional': provisional,
  'counts_from': '2026-12-10T02:30:00Z',
  'fee_starts_at': '2026-12-10T02:40:00Z',
  'minutes': const {'accruing', 'closed', 'final'}.contains(state) ? 20 : 5,
  'amount_vnd': const {'accruing', 'closed', 'final'}.contains(state)
      ? 10000
      : 0,
  'rate_vnd_per_minute': state == 'accruing' ? 1000 : 0,
  'next_rate_at': '2026-12-10T03:30:00Z',
  'next_rate_vnd_per_minute': 2000,
  'cap_vnd': 1000000,
  'cap_at': '2026-12-10T07:58:00Z',
};

Map<String, dynamic> noticeJson(
  String kind,
  String time, {
  bool applies = true,
  String episode = '01:10:00',
}) => {
  'key': '$kind@2026-12-10T${time}Z',
  'kind': kind,
  'at': '2026-12-10T${time}Z',
  'episode_at': '2026-12-10T${episode}Z',
  'idle_fee_applies': applies,
  'rate_vnd_per_minute': 1000,
};

ChargeProgress idleProgress({
  IdleProgress? idle,
  List<LiveChargeNotice> notices = const [],
  SessionState status = SessionState.reconciled,
  bool stopped = true,
}) => ChargeProgress(
  status: status,
  settlement: SettlementState.posted,
  connection: ConnectionState.online,
  quality: DataQuality.observed,
  updatedAt: DateTime.utc(2026, 12, 10),
  origin: SessionOrigin.rfid,
  paymentMode: PaymentMode.csmsBilled,
  serverCanStop: false,
  statementAvailable: false,
  limitValue: null,
  consumedWh: 1200,
  meterStopWh: stopped ? 1400 : null,
  energyWh: stopped ? 1200 : null,
  estimatedCostVnd: null,
  billingReviewRequired: false,
  idle: idle,
  notices: notices,
);

ChargeProgress noticedProgress(
  Map<String, dynamic>? idle,
  List<Map<String, dynamic>> notices,
) => idleProgress(
  idle: decodeIdleProgress(idle),
  notices: decodeLiveChargeNotices(notices),
);
