import 'package:flutter/material.dart';

import '../domain/charging_estimate.dart';
import '../l10n/app_copy.dart';
import '../l10n/update_time.dart';

String estimateRange(double? low, double? high, AppCopy copy) {
  if (low == null || high == null) {
    return copy.text('Chưa có ước tính', 'Estimate unavailable');
  }
  final min = (low / 5).floor() * 5;
  final max = (high / 5).ceil() * 5;
  if (min == max) return copy.text('Khoảng $min phút', 'About $min min');
  return copy.text('Khoảng $min–$max phút', 'About $min–$max min');
}

class TimeLeftReadout extends StatelessWidget {
  const TimeLeftReadout({
    super.key,
    required this.estimate,
    required this.copy,
    this.usable = true,
  });
  final TimeLeftEstimate? estimate;
  final AppCopy copy;
  final bool usable;

  @override
  Widget build(BuildContext context) {
    final e = estimate;
    final sourced = e != null && e.hasRange;
    final known = usable && sourced;
    final bulk = e?.target == EstimateTarget.bulkSoc;
    final range = estimateRange(
      known ? e.minMinutes : null,
      known ? e.maxMinutes : null,
      copy,
    );
    final summary = bulk
        ? '${copy.text('Đến mốc pin 80%', 'To 80% battery')}: $range'
        : known
        ? copy.text(
            'Còn ${range.replaceFirst('Khoảng', 'khoảng')}',
            '$range left',
          )
        : copy.text('Chưa rõ thời gian còn lại', 'Time left unknown');
    final source = sourced
        ? switch (e.kind) {
            EstimateKind.limit => copy.text(
              'Theo hạn mức phiên sạc',
              'Based on session limit',
            ),
            EstimateKind.history => copy.text(
              'Theo lịch sử · ${e.sampleCount} phiên',
              'Based on history · ${e.sampleCount} sessions',
            ),
            EstimateKind.socCurve => copy.text(
              'Theo mức pin và công suất',
              'Based on battery level and power',
            ),
            EstimateKind.unknown => '',
          }
        : copy.text('Chưa rõ nguồn ước tính', 'Estimate source unknown');
    return _EstimateDisclosure(
      summary: summary,
      copy: copy,
      details: [
        Text(source),
        Text(updatedLabel(e?.computedAt, copy)),
        if (bulk)
          Text(
            copy.text(
              'Mốc pin, không phải kết thúc sạc hay cổng trống.',
              'Battery milestone, not charging end or a free connector.',
            ),
          )
        else if (known)
          Text(
            copy.text(
              'Ước tính, không bảo đảm cổng sẽ trống.',
              'An estimate; the connector may remain occupied.',
            ),
          ),
      ],
    );
  }
}

class ArrivalWaitReadout extends StatelessWidget {
  const ArrivalWaitReadout({
    super.key,
    required this.estimate,
    required this.copy,
    this.legacyMinutes,
  });
  final double? legacyMinutes;
  final ArrivalWaitEstimate? estimate;
  final AppCopy copy;

  @override
  Widget build(BuildContext context) {
    final e = estimate;
    final legacy = e == null ? legacyMinutes : null;
    final label = legacy != null
        ? copy.text('Chờ ước tính', 'Estimated wait')
        : copy.text('Chờ lúc đến', 'Wait on arrival');
    final source = e != null && e.hasRange
        ? switch (e.source) {
            ArrivalWaitSource.limit => copy.text(
              'Theo hạn mức phiên sạc',
              'Based on session limit',
            ),
            ArrivalWaitSource.history => copy.text(
              'Theo lịch sử sạc',
              'Based on charging history',
            ),
            ArrivalWaitSource.socCurve => copy.text(
              'Theo mức pin và công suất',
              'Based on battery level and power',
            ),
            ArrivalWaitSource.briefAvailable ||
            ArrivalWaitSource.briefFreeingSoon ||
            ArrivalWaitSource.briefInUse => copy.text(
              'Giả định theo trạng thái, không bảo đảm cổng trống.',
              'Status-based assumption; a free connector is not guaranteed.',
            ),
            ArrivalWaitSource.unknown => '',
          }
        : copy.text('Chưa rõ nguồn ước tính', 'Estimate source unknown');
    return _EstimateDisclosure(
      summary:
          '$label: ${estimateRange(e?.minMinutes ?? legacy, e?.maxMinutes ?? legacy, copy)}',
      copy: copy,
      details: [Text(source), Text(updatedLabel(e?.computedAt, copy))],
    );
  }
}

class _EstimateDisclosure extends StatefulWidget {
  const _EstimateDisclosure({
    required this.summary,
    required this.details,
    required this.copy,
  });
  final String summary;
  final List<Widget> details;
  final AppCopy copy;
  @override
  State<_EstimateDisclosure> createState() => _EstimateDisclosureState();
}

class _EstimateDisclosureState extends State<_EstimateDisclosure> {
  bool _expanded = false;
  void _toggle() => setState(() => _expanded = !_expanded);

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Semantics(
        key: const Key('estimate-disclosure-toggle'),
        button: true,
        expanded: _expanded,
        label: widget.summary,
        hint: _expanded
            ? widget.copy.text('Thu gọn chi tiết', 'Hide details')
            : widget.copy.text('Xem chi tiết', 'View details'),
        onTap: _toggle,
        child: ExcludeSemantics(
          child: InkWell(
            onTap: _toggle,
            borderRadius: BorderRadius.circular(8),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        widget.summary,
                        style: Theme.of(context).textTheme.bodyMedium,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Icon(
                      _expanded
                          ? Icons.expand_less_rounded
                          : Icons.expand_more_rounded,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
      if (_expanded)
        Padding(
          key: const Key('estimate-disclosure-details'),
          padding: const EdgeInsets.only(bottom: 8),
          child: DefaultTextStyle.merge(
            style: Theme.of(context).textTheme.bodySmall,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: widget.details,
            ),
          ),
        ),
    ],
  );
}
