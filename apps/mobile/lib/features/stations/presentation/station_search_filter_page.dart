import 'package:flutter/material.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/widgets/app_page.dart';
import '../../../core/widgets/flow_page.dart';
import '../domain/station_discovery.dart';

typedef StationFilterDraft = ({
  StationSearchSort sort,
  ChargingSpeed? speed,
  SearchAvailability availability,
});

class StationSearchFilterPage extends StatefulWidget {
  const StationSearchFilterPage({
    super.key,
    required this.copy,
    required this.initial,
    required this.statusLabel,
    required this.onBack,
    required this.onApply,
  });
  final AppCopy copy;
  final StationFilterDraft initial;
  final String Function(SearchAvailability) statusLabel;
  final VoidCallback onBack;
  final Future<bool> Function(StationFilterDraft) onApply;
  @override
  State<StationSearchFilterPage> createState() =>
      _StationSearchFilterPageState();
}

class _StationSearchFilterPageState extends State<StationSearchFilterPage> {
  late StationFilterDraft _draft = widget.initial;
  bool _busy = false;
  String? _error;
  bool get _availableOnly =>
      _draft.sort != StationSearchSort.all || _draft.speed != null;

  Future<void> _apply() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final applied = await widget.onApply((
        sort: _draft.sort,
        speed: _draft.speed,
        availability: _availableOnly
            ? SearchAvailability.available
            : _draft.availability,
      ));
      if (mounted && !applied) {
        setState(
          () => _error = widget.copy.text(
            'Chưa áp dụng. Cần điểm đi và đồng ý chia sẻ để tìm gần nhất.',
            'Not applied. Nearest requires a starting point and sharing consent.',
          ),
        );
      }
    } catch (_) {
      if (mounted) {
        setState(
          () => _error = widget.copy.text(
            'Chưa áp dụng được bộ lọc. Hãy thử lại hoặc trở lại chọn điểm đi.',
            'Filters could not be applied. Retry or return to choose a starting point.',
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _option(
    String key,
    String label,
    bool selected,
    VoidCallback select,
  ) => Semantics(
    selected: selected,
    child: OutlinedButton.icon(
      key: Key(key),
      onPressed: _busy
          ? null
          : () => setState(() {
              select();
              _error = null;
            }),
      icon: Icon(
        selected ? Icons.radio_button_checked : Icons.radio_button_unchecked,
      ),
      label: Align(alignment: Alignment.centerLeft, child: Text(label)),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final copy = widget.copy;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, result) {
        if (!didPop && !_busy) widget.onBack();
      },
      child: Scaffold(
        key: const Key('station-filter-page'),
        appBar: AppBar(
          leading: IconButton(
            key: const Key('station-filter-back'),
            tooltip: copy.back,
            onPressed: _busy ? null : widget.onBack,
            icon: const Icon(Icons.arrow_back),
          ),
          title: Text(copy.text('Bộ lọc', 'Filters')),
        ),
        body: AppPage(
          key: ValueKey(_error),
          children: [
            if (_error != null) ...[
              FailureNotice(_error),
              OutlinedButton(
                key: const Key('station-filter-origin-recovery'),
                onPressed: _busy ? null : widget.onBack,
                child: Text(
                  copy.text(
                    'Trở lại chọn điểm đi',
                    'Return to choose starting point',
                  ),
                ),
              ),
            ],
            InfoCard(
              children: [
                Text(
                  copy.text('Chế độ tìm trạm', 'Station search mode'),
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                _option(
                  'filter-mode-all',
                  copy.text('Tất cả', 'All'),
                  _draft.sort == StationSearchSort.all && _draft.speed == null,
                  () => _draft = (
                    sort: StationSearchSort.all,
                    speed: null,
                    availability: _draft.availability,
                  ),
                ),
                _option(
                  'filter-mode-nearest',
                  copy.text('Gần nhất', 'Nearest'),
                  _draft.sort == StationSearchSort.nearest,
                  () => _draft = (
                    sort: StationSearchSort.nearest,
                    speed: null,
                    availability: _draft.availability,
                  ),
                ),
                _option(
                  'filter-mode-price',
                  copy.text('Giá tốt nhất', 'Best price'),
                  _draft.sort == StationSearchSort.price,
                  () => _draft = (
                    sort: StationSearchSort.price,
                    speed: null,
                    availability: _draft.availability,
                  ),
                ),
                _option(
                  'filter-mode-ultra',
                  copy.text(
                    'Siêu nhanh · DC ≥150 kW',
                    'Ultra-fast · DC ≥150 kW',
                  ),
                  _draft.speed != null,
                  () => _draft = (
                    sort: StationSearchSort.all,
                    speed: ChargingSpeed.ultraFast,
                    availability: _draft.availability,
                  ),
                ),
              ],
            ),
            InfoCard(
              children: [
                Text(
                  copy.text('Tình trạng', 'Availability'),
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                if (_availableOnly)
                  Text(
                    copy.text(
                      'Chỉ hiện trạm có ít nhất một súng tương thích có thể sạc ngay.',
                      'Only stations with at least one compatible gun available now.',
                    ),
                    key: const Key('station-availability-fixed'),
                  )
                else
                  for (final status in SearchAvailability.values)
                    _option(
                      'station-availability-${status.apiValue}',
                      widget.statusLabel(status),
                      _draft.availability == status,
                      () => _draft = (
                        sort: _draft.sort,
                        speed: _draft.speed,
                        availability: status,
                      ),
                    ),
              ],
            ),
          ],
        ),
        bottomNavigationBar: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 8),
            child: LayoutBuilder(
              builder: (context, box) {
                final reset = OutlinedButton(
                  key: const Key('station-filter-reset'),
                  onPressed: _busy
                      ? null
                      : () => setState(() {
                          _draft = (
                            sort: StationSearchSort.nearest,
                            speed: null,
                            availability: SearchAvailability.available,
                          );
                          _error = null;
                        }),
                  child: Text(copy.text('Đặt lại', 'Reset')),
                );
                final apply = FilledButton(
                  key: const Key('station-filter-apply'),
                  onPressed: _busy ? null : _apply,
                  child: Text(copy.text('Áp dụng', 'Apply')),
                );
                if (MediaQuery.textScalerOf(context).scale(14) > 20) {
                  return Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [reset, const SizedBox(height: 8), apply],
                  );
                }
                return Row(
                  children: [
                    Expanded(child: reset),
                    const SizedBox(width: 12),
                    Expanded(child: apply),
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}
