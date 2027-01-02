import 'dart:async';
import 'package:flutter/material.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/widgets/flow_page.dart';
import '../domain/idle_progress.dart';

class LiveIdlePanel extends StatefulWidget {
  const LiveIdlePanel({
    super.key,
    required this.idle,
    required this.notice,
    required this.fresh,
    required this.elapsed,
    required this.copy,
    required this.dismiss,
    this.feeApplies,
  });
  final IdleProgress? idle;
  final LiveChargeNotice? notice;
  final bool fresh;
  final Duration Function() elapsed;
  final AppCopy copy;
  final VoidCallback dismiss;
  final bool? feeApplies;

  @override
  State<LiveIdlePanel> createState() => _LiveIdlePanelState();
}

class _LiveIdlePanelState extends State<LiveIdlePanel> {
  Timer? _timer;
  @override
  void initState() {
    super.initState();
    _syncTimer();
  }

  @override
  void didUpdateWidget(LiveIdlePanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncTimer();
  }

  void _syncTimer() {
    if (widget.fresh && widget.idle?.remaining(widget.elapsed()) != null) {
      _timer ??= Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() {});
      });
    } else {
      _timer?.cancel();
      _timer = null;
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final idle = widget.idle, notice = widget.notice, c = widget.copy;
    final remaining = widget.fresh ? idle?.remaining(widget.elapsed()) : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (notice != null && widget.fresh)
          Card(
            key: const Key('live-idle-notice'),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Semantics(
                    liveRegion: true,
                    child: Text(
                      liveNoticeMessage(
                        notice,
                        idle,
                        c,
                        sinceResponse: widget.elapsed(),
                      ),
                    ),
                  ),
                  TextButton(
                    onPressed: widget.dismiss,
                    child: Text(c.text('Đóng', 'Dismiss')),
                  ),
                ],
              ),
            ),
          ),
        if (notice != null &&
            widget.fresh &&
            idle != null &&
            idle.state != IdleState.none &&
            widget.feeApplies != false)
          const SizedBox(height: 12),
        if (idle != null &&
            idle.state != IdleState.none &&
            widget.feeApplies != false)
          InfoCard(
            key: const Key('live-idle-panel'),
            children: [
              Text(
                c.text('Phí chiếm chỗ', 'Idle occupancy fee'),
                style: Theme.of(context).textTheme.titleLarge,
              ),
              Text(switch (idle.state) {
                IdleState.waiting => c.text(
                  'Xe tạm ngừng nhận điện',
                  'Vehicle paused charging',
                ),
                IdleState.grace => c.text(
                  'Trong thời gian miễn phí',
                  'Within the free period',
                ),
                IdleState.accruing => c.text(
                  'Đang tính phí chiếm chỗ',
                  'Idle fees are accruing',
                ),
                IdleState.closed => c.text(
                  'Đã dừng đếm · Chờ chốt phí',
                  'Counting stopped · Fee pending',
                ),
                IdleState.finalFee => c.text(
                  'Phí đã chốt · Xem bảng kê',
                  'Fee finalized · See statement',
                ),
                _ => c.text('Chưa rõ trạng thái phí', 'Fee status unavailable'),
              }),
              if (!widget.fresh)
                Text(
                  c.text(
                    'Dữ liệu gần nhất. Đang chờ cập nhật; chưa thể đếm ngược.',
                    'Last reading. Awaiting an update; countdown unavailable.',
                  ),
                ),
              if (remaining != null) ...[
                Text(
                  idle.state == IdleState.waiting
                      ? c.text(
                          'Còn lại trước mốc tính thời gian chiếm chỗ',
                          'Until idle time starts',
                        )
                      : c.text(
                          'Còn lại trước mốc bắt đầu thu phí',
                          'Until idle fees start',
                        ),
                ),
                Text(
                  _countdown(remaining),
                  key: const Key('idle-countdown'),
                  style: Theme.of(context).textTheme.headlineLarge,
                ),
                if (remaining == Duration.zero)
                  Text(
                    c.text(
                      'Đã tới mốc. Đang chờ trạng thái từ trụ.',
                      'Milestone reached. Waiting for the charger status.',
                    ),
                  ),
              ],
              if (widget.fresh &&
                  idle.state == IdleState.grace &&
                  idle.feeStartsAt == null)
                Text(
                  c.text(
                    'Chưa có mốc thu phí.',
                    'No fee start time is available.',
                  ),
                ),
              if (idle.state != IdleState.unknown) ...[
                ValueLine(
                  c.text('Số tiền', 'Amount'),
                  vnd(idle.amountVnd, copy: c),
                ),
                if (idle.provisional == true)
                  Text(
                    c.text(
                      'Tạm tính. Phí này sẽ bị huỷ nếu xe sạc lại trước khi phiên dừng.',
                      'Provisional. This fee is cancelled if charging resumes before the session ends.',
                    ),
                  ),
                if (idle.state == IdleState.accruing)
                  ValueLine(
                    c.text('Bậc phí hiện tại', 'Current rate'),
                    _rate(idle.rateVndPerMinute, c),
                  ),
                ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  title: Text(
                    c.text('Chi tiết phí và bậc', 'Fee and rate details'),
                  ),
                  children: [
                    if (idle.minutes != null)
                      ValueLine(
                        c.text(
                          'Thời gian gồm cả miễn phí',
                          'Time including the free period',
                        ),
                        '${idle.minutes} ${c.text('phút', 'min')}',
                      ),
                    if (idle.feeStartsAt != null)
                      ValueLine(
                        c.text('Bắt đầu thu phí (ICT)', 'Fee starts (ICT)'),
                        ictDateTime(idle.feeStartsAt!),
                      ),
                    if (idle.nextRateAt != null &&
                        idle.nextRateVndPerMinute != null)
                      ValueLine(
                        c.text('Bậc phí tiếp theo (ICT)', 'Next rate (ICT)'),
                        '${_rate(idle.nextRateVndPerMinute, c)} · ${ictDateTime(idle.nextRateAt!)}',
                      ),
                    if (idle.capVnd != null)
                      ValueLine(
                        c.text('Trần phí', 'Fee cap'),
                        vnd(idle.capVnd, copy: c),
                      ),
                    if (idle.capAt != null)
                      ValueLine(
                        c.text('Mốc chạm trần (ICT)', 'Cap reached (ICT)'),
                        ictDateTime(idle.capAt!),
                      ),
                    if (idle.serverTime != null)
                      ValueLine(
                        c.text(
                          'Cập nhật từ máy chủ (ICT)',
                          'Server update (ICT)',
                        ),
                        ictDateTime(idle.serverTime!),
                      ),
                  ],
                ),
              ],
            ],
          ),
      ],
    );
  }
}

String liveNoticeMessage(
  LiveChargeNotice notice,
  IdleProgress? idle,
  AppCopy c, {
  Duration sinceResponse = Duration.zero,
}) => switch (notice.kind) {
  'target_soc_reached' => c.text(
    'Pin đã đạt mức đặt trước.',
    'Target battery level reached.',
  ),
  'vehicle_paused' =>
    notice.idleFeeApplies == true
        ? c.text(
            'Xe đã ngừng nhận điện. Nếu không sạc lại trong 10 phút, thời gian chiếm chỗ bắt đầu được tính.',
            'The vehicle stopped receiving power. Idle time starts if charging does not resume within 10 minutes.',
          )
        : c.text(
            'Xe đã ngừng nhận điện.',
            'The vehicle stopped receiving power.',
          ),
  'charging_ended' =>
    notice.idleFeeApplies == true &&
            idle?.state == IdleState.grace &&
            (idle?.remaining(sinceResponse)?.inMilliseconds ?? 0) > 0
        ? c.text(
            'Đã ngừng sạc. Rút súng trước ${ictDateTime(idle!.feeStartsAt!)} để tránh phí.',
            'Charging stopped. Unplug before ${ictDateTime(idle.feeStartsAt!)} to avoid fees.',
          )
        : c.text('Đã ngừng sạc.', 'Charging stopped.'),
  'idle_grace_ending' => c.text(
    'Sắp hết thời gian miễn phí. Rút súng để tránh phí chiếm chỗ.',
    'The free period is ending. Unplug to avoid idle fees.',
  ),
  'idle_fee_started' => c.text(
    'Đang tính phí chiếm chỗ: ${_rate(idle?.rateVndPerMinute, c)}.',
    'Idle fees are accruing: ${_rate(idle?.rateVndPerMinute, c)}.',
  ),
  _ => '',
};

String _rate(int? value, AppCopy c) => value == null
    ? c.text('Chưa rõ', 'Unavailable')
    : '${vnd(value, copy: c)}/${c.text('phút', 'min')}';
String _countdown(Duration value) {
  final seconds = (value.inMilliseconds / 1000).ceil();
  return '${(seconds ~/ 60).toString().padLeft(2, '0')}:${(seconds % 60).toString().padLeft(2, '0')}';
}
