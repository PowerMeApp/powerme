import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/flow_page.dart';
import '../application/session_telemetry_controller.dart';

class SessionTelemetryPanel extends StatelessWidget {
  const SessionTelemetryPanel({
    super.key,
    required this.controller,
    required this.copy,
    this.showSoc = true,
  });
  final SessionTelemetryController controller;
  final AppCopy copy;
  final bool showSoc;
  @override
  Widget build(BuildContext context) {
    final latest = controller.current;
    String value(double? n, String unit) => n == null
        ? copy.text('Chưa có số đo', 'No measurement')
        : '${localeNumber(n, copy)} $unit';
    final reason = switch (latest?.reason) {
      'battery_nearly_full' => copy.text(
        'Pin gần đầy nên công suất sạc giảm.',
        'Charging power is lower because the battery is nearly full.',
      ),
      'station_limiting_power' => copy.text(
        'Trụ đang giới hạn công suất do nhiệt độ cao.',
        'The charger is limiting power because of high temperature.',
      ),
      'station_sharing_power' => copy.text(
        'Trụ đang chia sẻ công suất với phiên sạc khác.',
        'The charger is sharing power with another charging session.',
      ),
      _ => null,
    };
    return InfoCard(
      children: [
        Text(
          copy.text('Số đo phiên sạc', 'Charging measurements'),
          style: Theme.of(context).textTheme.titleMedium,
        ),
        if (controller.status != TelemetryStatus.connected || latest == null)
          Text(
            controller.status == TelemetryStatus.disconnected
                ? copy.text(
                    'Mất kết nối số đo. Tiến độ vẫn được cập nhật.',
                    'Measurement connection lost. Charging progress continues updating.',
                  )
                : copy.text(
                    'Đang chờ số đo mới từ trụ.',
                    'Waiting for new measurements from the charger.',
                  ),
          ),
        ValueLine(
          copy.text('Công suất', 'Power'),
          value(latest?.powerKw, 'kW'),
        ),
        if (showSoc)
          ValueLine(
            copy.text('Mức pin', 'Battery level'),
            value(latest?.soc, '%'),
          ),
        if (reason != null) Text(reason),
        if (controller.points.isNotEmpty)
          Text(
            copy.text(
              'Số đo gần nhất: ${_time(controller.points.last.receivedAt)} (ICT)',
              'Last measurement: ${_time(controller.points.last.receivedAt)} (ICT)',
            ),
          ),
        ExpansionTile(
          key: const Key('session-telemetry-charts'),
          tilePadding: EdgeInsets.zero,
          title: Text(
            copy.text('Biểu đồ công suất và pin', 'Power and battery charts'),
          ),
          children: [
            _chart(context, copy.text('Công suất (kW)', 'Power (kW)'), false),
            _chart(
              context,
              copy.text('Mức pin (%)', 'Battery level (%)'),
              true,
            ),
            Text(
              copy.text(
                'Thời gian đo (ICT). Khoảng trống là thiếu số đo.',
                'Measurement time (ICT). Gaps indicate missing measurements.',
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _chart(BuildContext context, String title, bool soc) {
    final points = controller.points;
    final values = points.map((p) => soc ? p.soc : p.powerKw).toList();
    final known = values.whereType<double>().toList();
    final color = soc ? PowerMeColors.gold : PowerMeColors.teal;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(title, style: Theme.of(context).textTheme.titleSmall),
          if (known.isEmpty)
            Text(copy.text('Chưa có số đo', 'No measurement'))
          else
            Semantics(
              label:
                  '$title: ${known.map((v) => localeNumber(v, copy)).join(', ')}',
              child: SizedBox(
                height: 130,
                child: CustomPaint(
                  key: Key(soc ? 'session-soc-chart' : 'session-power-chart'),
                  painter: _TelemetryPainter(
                    points,
                    values,
                    color,
                    soc ? 100 : math.max(1, known.reduce(math.max)).toDouble(),
                  ),
                ),
              ),
            ),
          if (points.isNotEmpty)
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              spacing: 16,
              runSpacing: 8,
              children: [
                Text(_time(points.first.time)),
                Text(_time(points.last.time)),
              ],
            ),
        ],
      ),
    );
  }
}

String _time(DateTime time) => time
    .toUtc()
    .add(const Duration(hours: 7))
    .toIso8601String()
    .substring(11, 19);

class _TelemetryPainter extends CustomPainter {
  _TelemetryPainter(this.points, this.values, this.color, this.maximum);
  final List<TelemetryPoint> points;
  final List<double?> values;
  final Color color;
  final double maximum;
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = 2
      ..style = PaintingStyle.stroke;
    final start = points.first.time.millisecondsSinceEpoch;
    final span = math.max(1, points.last.time.millisecondsSinceEpoch - start);
    Offset? previous;
    for (var i = 0; i < points.length; i++) {
      final value = values[i];
      if (value == null) {
        previous = null;
        continue;
      }
      final position = Offset(
        4 +
            (size.width - 8) *
                (points[i].time.millisecondsSinceEpoch - start) /
                span,
        size.height - 4 - (size.height - 8) * (value / maximum).clamp(0, 1),
      );
      if (previous != null) canvas.drawLine(previous, position, paint);
      canvas.drawCircle(position, 2, Paint()..color = color);
      previous = position;
    }
  }

  @override
  bool shouldRepaint(_TelemetryPainter old) =>
      old.points != points || old.color != color;
}
