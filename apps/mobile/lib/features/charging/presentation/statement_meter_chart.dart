import 'charge_energy_label.dart';
import 'package:flutter/material.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/flow_page.dart';
import '../domain/statement_details.dart';

class StatementMeterChart extends StatelessWidget {
  const StatementMeterChart({
    super.key,
    required this.meters,
    required this.copy,
  });
  final List<StatementMeter> meters;
  final AppCopy copy;
  @override
  Widget build(BuildContext context) {
    if (meters.isEmpty) return const SizedBox.shrink();
    return InfoCard(
      children: [
        Text(
          copy.text('Điện năng theo thời gian', 'Energy over time'),
          style: Theme.of(context).textTheme.titleMedium,
        ),
        Text(copy.text('Chỉ số công tơ (kWh)', 'Meter reading (kWh)')),
        Text(
          '${chargeEnergyLabel(meters.first.wh, copy)} / ${chargeEnergyLabel(meters.last.wh, copy)}',
        ),
        ExcludeSemantics(
          child: SizedBox(
            height: 140,
            width: double.infinity,
            child: CustomPaint(painter: _MeterPainter(meters)),
          ),
        ),
        Text(
          '${ictDateTime(meters.first.at)} / ${ictDateTime(meters.last.at)}',
        ),
        ExpansionTile(
          title: Text(copy.text('Xem số đo', 'View readings')),
          children: [
            for (final point in meters)
              ValueLine(
                ictDateTime(point.at),
                chargeEnergyLabel(point.wh, copy),
              ),
          ],
        ),
      ],
    );
  }
}

class _MeterPainter extends CustomPainter {
  const _MeterPainter(this.meters);
  final List<StatementMeter> meters;
  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty || meters.isEmpty) return;
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    final paint = Paint()
      ..color = PowerMeColors.teal
      ..strokeWidth = 3;
    final min = meters.first.wh, max = meters.last.wh;
    final duration = meters.last.at.difference(meters.first.at).inMicroseconds;
    for (final point in meters) {
      final x = duration == 0
          ? size.width / 2
          : 6 +
                (size.width - 12) *
                    point.at.difference(meters.first.at).inMicroseconds /
                    duration;
      final y = max == min
          ? size.height / 2
          : size.height -
                6 -
                (size.height - 12) * (point.wh - min) / (max - min);
      // Only actual samples are painted; gaps are not invented telemetry.
      canvas.drawCircle(Offset(x, y), 3, paint);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_MeterPainter oldDelegate) => oldDelegate.meters != meters;
}
