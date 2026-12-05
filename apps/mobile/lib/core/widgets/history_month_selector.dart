import 'package:flutter/material.dart';
import '../domain/history_month.dart';
import '../l10n/app_copy.dart';

class HistoryMonthSelector extends StatelessWidget {
  const HistoryMonthSelector({
    super.key,
    required this.value,
    required this.copy,
    required this.onChanged,
  });
  final HistoryMonth? value;
  final AppCopy copy;
  final ValueChanged<HistoryMonth?> onChanged;
  @override
  Widget build(BuildContext context) {
    final now = HistoryMonth.of(DateTime.now());
    final year = value?.year ?? now.year;
    return LayoutBuilder(
      builder: (context, constraints) {
        final stacked =
            constraints.maxWidth < 320 ||
            MediaQuery.textScalerOf(context).scale(14) > 20;
        final monthWidth = stacked
            ? constraints.maxWidth
            : (constraints.maxWidth - 12) * .60;
        final yearWidth = stacked
            ? constraints.maxWidth
            : (constraints.maxWidth - 12) * .40;
        return Wrap(
          spacing: 12,
          runSpacing: 8,
          children: [
            SizedBox(
              width: monthWidth,
              child: DropdownButtonFormField<int>(
                key: ValueKey(('history-month', value?.month)),
                initialValue: value?.month ?? 0,
                isExpanded: true,
                itemHeight: null,
                isDense: false,
                decoration: InputDecoration(
                  labelText: copy.text('Tháng', 'Month'),
                ),
                items: [
                  DropdownMenuItem(
                    value: 0,
                    child: Text(copy.text('Tất cả các tháng', 'All months')),
                  ),
                  for (var m = 1; m <= 12; m++)
                    DropdownMenuItem(
                      value: m,
                      child: Text(copy.text('Tháng $m', 'Month $m')),
                    ),
                ],
                onChanged: (m) {
                  if (m != null) {
                    onChanged(m == 0 ? null : HistoryMonth(year, m));
                  }
                },
              ),
            ),
            SizedBox(
              width: yearWidth,
              child: DropdownButtonFormField<int>(
                key: ValueKey(('history-year', year)),
                initialValue: year,
                isExpanded: true,
                itemHeight: null,
                isDense: false,
                decoration: InputDecoration(
                  labelText: copy.text('Năm', 'Year'),
                ),
                items: [
                  for (
                    var y = (year < 2000 ? year : 2000);
                    y <= (year > now.year + 1 ? year : now.year + 1);
                    y++
                  )
                    DropdownMenuItem(value: y, child: Text('$y')),
                ],
                onChanged: (y) {
                  if (y != null) {
                    onChanged(HistoryMonth(y, value?.month ?? now.month));
                  }
                },
              ),
            ),
          ],
        );
      },
    );
  }
}

class HistoryMonthHeading extends StatelessWidget {
  const HistoryMonthHeading({super.key, required this.at, required this.copy});
  final DateTime at;
  final AppCopy copy;
  @override
  Widget build(BuildContext context) {
    final month = HistoryMonth.of(at);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Semantics(
        header: true,
        child: Text(
          copy.text(
            'Tháng ${month.month}/${month.year}',
            '${month.month}/${month.year}',
          ),
          style: Theme.of(context).textTheme.titleMedium,
        ),
      ),
    );
  }
}

bool beginsHistoryMonth<T>(
  List<T> items,
  int index,
  DateTime Function(T) timestamp,
) =>
    index == 0 ||
    HistoryMonth.of(timestamp(items[index])) !=
        HistoryMonth.of(timestamp(items[index - 1]));
String compactHistoryTime(DateTime at) {
  final t = at.toUtc().add(const Duration(hours: 7));
  String two(int v) => v.toString().padLeft(2, '0');
  return '${two(t.hour)}:${two(t.minute)} - ${two(t.day)}/${two(t.month)}';
}
