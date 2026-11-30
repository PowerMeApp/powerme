import 'package:flutter/material.dart';
import '../domain/charging_capability.dart';
import '../l10n/app_copy.dart';

String _n(double n) => n.toStringAsFixed(n == n.roundToDouble() ? 0 : 1);
String _limiter(CapabilityLimiter l, AppCopy c) => switch (l) {
  CapabilityLimiter.vehicle => c.text('Giới hạn bởi xe', 'Limited by vehicle'),
  CapabilityLimiter.charger => c.text('Giới hạn bởi trụ', 'Limited by charger'),
  CapabilityLimiter.unknown => '',
};

class ConnectorCapabilityReadout extends StatelessWidget {
  const ConnectorCapabilityReadout({
    super.key,
    required this.copy,
    this.model,
    this.fit,
  });
  final AppCopy copy;
  final ChargerModel? model;
  final VehicleFit? fit;
  @override
  Widget build(BuildContext context) {
    final m = model;
    final kw = fit?.effectiveKw;
    final details = <Widget>[
      if (m?.code case final code?) Text(code),
      if (m?.vendor case final vendor?) Text(vendor),
      if (m?.series case final series?) Text(series),
      if (m?.minVoltageV != null && m?.maxVoltageV != null)
        Text(
          '${copy.text('Điện áp trụ', 'Charger voltage')}: ${_n(m!.minVoltageV!)}–${_n(m.maxVoltageV!)} V',
        )
      else ...[
        if (m?.minVoltageV case final low?)
          Text(
            '${copy.text('Điện áp tối thiểu', 'Minimum voltage')}: ${_n(low)} V',
          ),
        if (m?.maxVoltageV case final high?)
          Text(
            '${copy.text('Điện áp tối đa', 'Maximum voltage')}: ${_n(high)} V',
          ),
      ],
      if (m?.maxCurrentA case final amps?)
        Text('${copy.text('Dòng tối đa', 'Maximum current')}: ${_n(amps)} A'),
      if (kw != null)
        Text(
          '${copy.text('Khả năng sạc', 'Charging capability')}: ${_n(kw)} kW',
        ),
      if (kw != null && fit!.limitedBy != CapabilityLimiter.unknown)
        Text(_limiter(fit!.limitedBy, copy)),
    ];
    return details.isEmpty
        ? const SizedBox.shrink()
        : _Disclosure(copy: copy, children: details);
  }
}

class EvCapabilityReadout extends StatelessWidget {
  const EvCapabilityReadout({
    super.key,
    required this.copy,
    this.info,
    this.fit,
    this.live = true,
  });
  final AppCopy copy;
  final EvInfo? info;
  final EvFit? fit;
  final bool live;
  @override
  Widget build(BuildContext context) {
    final soc = info?.socNow;
    final kw = fit?.effectiveKw;
    final bulk = info?.bulkSoc;
    final minutes = fit?.estMinutesToBulk;
    final details = <Widget>[
      if (kw != null)
        Text(
          '${copy.text('Khả năng nhận tối đa khoảng', 'Maximum receiving capability about')} ${_n(kw)} kW',
        ),
      if (kw != null && fit!.limitedBy != CapabilityLimiter.unknown)
        Text(_limiter(fit!.limitedBy, copy)),
      if (live &&
          fit?.voltageOk != false &&
          bulk != null &&
          minutes != null) ...[
        Text(
          minutes == 0
              ? copy.text('Đã qua ${_n(bulk)}%', 'Passed ${_n(bulk)}%')
              : copy.text(
                  'Khoảng $minutes phút nữa tới ${_n(bulk)}%',
                  'About $minutes min to ${_n(bulk)}%',
                ),
        ),
        Text(
          copy.text(
            'Mốc pin, không phải kết thúc sạc hay cổng trống.',
            'Battery milestone, not charging end or a free connector.',
          ),
        ),
      ],
      if (kw != null)
        Text(
          copy.text(
            'Khả năng ước tính, không phải công suất đo thực tế.',
            'Estimated capability, not measured power.',
          ),
        ),
    ];
    if (soc == null && details.isEmpty && fit?.voltageOk != false) {
      return const SizedBox.shrink();
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (live && soc != null)
          Text('${copy.text('Mức pin', 'Battery level')}: ${_n(soc)}%'),
        if (fit?.voltageOk == false)
          Text(
            copy.text(
              'Xe không tương thích điện áp với trụ này',
              'Vehicle voltage is incompatible with this charger',
            ),
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
        if (details.isNotEmpty) _Disclosure(copy: copy, children: details),
      ],
    );
  }
}

class _Disclosure extends StatelessWidget {
  const _Disclosure({required this.copy, required this.children});
  final AppCopy copy;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => ExpansionTile(
    minTileHeight: 48,
    tilePadding: EdgeInsets.zero,
    childrenPadding: const EdgeInsets.only(bottom: 8),
    expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
    title: Text(copy.text('Thông số sạc', 'Charging specifications')),
    children: children,
  );
}
