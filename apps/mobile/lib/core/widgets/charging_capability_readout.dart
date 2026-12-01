import 'package:flutter/material.dart';
import '../domain/charging_capability.dart';
import '../l10n/app_copy.dart';

String _n(double n) => n.toStringAsFixed(n == n.roundToDouble() ? 0 : 1);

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
    if ((!live || soc == null) && fit?.voltageOk != false) {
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
      ],
    );
  }
}
