import 'dart:async';
import 'package:flutter/material.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/widgets/flow_page.dart';
import '../domain/station_tariff.dart';

class TariffCard extends StatefulWidget {
  const TariffCard({
    super.key,
    required this.copy,
    required this.tariff,
    required this.onRefresh,
    this.loading = false,
    this.failed = false,
  });
  final AppCopy copy;
  final StationTariff? tariff;
  final VoidCallback onRefresh;
  final bool loading;
  final bool failed;
  @override
  State<TariffCard> createState() => _TariffCardState();
}

class _TariffCardState extends State<TariffCard> with WidgetsBindingObserver {
  Timer? _timer;
  bool? _visible;
  bool _foreground = true;
  DateTime? _firedBoundary;
  @override
  void initState() {
    super.initState();
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    _foreground = lifecycle == null || lifecycle == AppLifecycleState.resumed;
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  @override
  void didUpdateWidget(TariffCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    _sync();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    _sync();
  }

  void _sync() {
    final visible = _foreground && (ModalRoute.isCurrentOf(context) ?? true);
    final reopened = _visible == false && visible;
    _visible = visible;
    _timer?.cancel();
    if (!visible) return;
    if (reopened) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _visible == true && !widget.loading) widget.onRefresh();
      });
    }
    final boundary = widget.tariff?.refreshAt;
    if (widget.loading ||
        widget.failed ||
        boundary == null ||
        boundary == _firedBoundary) {
      return;
    }
    final delay = boundary.difference(DateTime.now().toUtc());
    if (delay <= Duration.zero) return;
    _timer = Timer(delay, () {
      _firedBoundary = boundary;
      if (mounted && _visible == true) widget.onRefresh();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = widget.copy;
    final tariff = widget.tariff;
    final current = tariff?.current;
    return InfoCard(
      children: [
        Semantics(
          header: true,
          child: Text(
            copy.text('Biểu giá sạc', 'Charging tariff'),
            style: Theme.of(context).textTheme.titleLarge,
          ),
        ),
        if (widget.loading)
          LinearProgressIndicator(
            semanticsLabel: copy.text('Đang cập nhật giá', 'Refreshing tariff'),
          ),
        if (widget.failed)
          FailureNotice(
            copy.text(
              'Chưa cập nhật được biểu giá. Hãy thử lại.',
              'Could not refresh the tariff. Please try again.',
            ),
          ),
        if (tariff == null)
          Text(
            copy.text('Chưa xác định giá hiện tại', 'Current price unknown'),
            key: const Key('tariff-current'),
          ),
        if (tariff == null && !widget.loading && !widget.failed)
          Text(
            copy.text(
              'Đơn vị vận hành chưa có biểu giá. Chưa thể bắt đầu sạc.',
              'The operator has no tariff available. Charging cannot start yet.',
            ),
          ),
        if (tariff == null) ...[
          Text(
            copy.text(
              'Ngày áp dụng chưa xác định · Giá do đơn vị vận hành niêm yết',
              'Effective date unknown · Prices listed by the operator',
            ),
          ),
          Text(
            copy.text(
              'Giữ tạm theo giá cao nhất trong ngày; mức giữ chưa xác định khi chưa có biểu giá. Tiền thực tế xem ở bảng kê.',
              'Credit is held using the day’s highest price; the hold is unknown until a tariff is available. See your statement for actual charges.',
            ),
          ),
        ],
        if (tariff != null) ...[
          Text(copy.text('Giá hiện tại', 'Current price')),
          Text(
            current == null
                ? copy.text(
                    'Chưa xác định giá hiện tại',
                    'Current price unknown',
                  )
                : '${vnd(current.pricePerKwhVnd, copy: copy)}/${tariff.unit}',
            key: const Key('tariff-current'),
            style: Theme.of(context).textTheme.headlineSmall,
          ),
          Text(
            copy.text(
              'Áp dụng ngày ${calendarDate(tariff.effectiveDate)} · Giờ Việt Nam (ICT)',
              'Effective ${calendarDate(tariff.effectiveDate)} · Vietnam time (ICT)',
            ),
          ),
          const SizedBox(height: 8),
          Text(
            copy.text(
              'Giữ tạm theo giá cao nhất hôm nay ${vnd(tariff.maxPricePerKwhVnd, copy: copy)}/kWh; tiền thực tế tính theo khung giờ lúc sạc, xem ở bảng kê.',
              'Credit is held using today’s highest price of ${vnd(tariff.maxPricePerKwhVnd, copy: copy)}/kWh; actual charges follow the time bands during charging. See your statement.',
            ),
          ),
          Text(
            copy.text(
              'Giá do đơn vị vận hành niêm yết',
              'Prices listed by the operator',
            ),
          ),
        ],
        if (tariff != null)
          ExpansionTile(
            key: const Key('tariff-periods'),
            tilePadding: EdgeInsets.zero,
            childrenPadding: EdgeInsets.zero,
            title: Text(copy.text('Tất cả khung giờ', 'All time bands')),
            children: [
              for (final period in tariff.periods)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        '${period.timeStart}–${period.timeEnd} · ${_band(period.band, copy)}',
                      ),
                      Text(
                        '${vnd(period.pricePerKwhVnd, copy: copy)}/${tariff.unit}',
                      ),
                    ],
                  ),
                ),
            ],
          ),
        OutlinedButton.icon(
          key: const Key('tariff-refresh'),
          onPressed: widget.loading ? null : widget.onRefresh,
          icon: const Icon(Icons.refresh),
          label: Text(copy.text('Cập nhật biểu giá', 'Refresh tariff')),
        ),
      ],
    );
  }
}

String _band(TariffBand band, AppCopy copy) => switch (band) {
  TariffBand.offPeak => copy.text('Thấp điểm', 'Off-peak'),
  TariffBand.normal => copy.text('Bình thường', 'Normal'),
  TariffBand.peak => copy.text('Cao điểm', 'Peak'),
};
