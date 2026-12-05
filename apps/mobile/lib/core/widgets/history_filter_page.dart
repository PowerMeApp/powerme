import 'package:flutter/material.dart';
import '../l10n/app_copy.dart';
import 'flow_page.dart';

class HistoryFilterPage extends StatelessWidget {
  const HistoryFilterPage({
    super.key,
    required this.copy,
    required this.children,
    required this.onBack,
    required this.onReset,
    required this.onApply,
  });
  final AppCopy copy;
  final List<Widget> children;
  final VoidCallback onBack, onReset, onApply;

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    onPopInvokedWithResult: (didPop, result) {
      if (!didPop) onBack();
    },
    child: FlowPage(
      title: copy.text('Bộ lọc', 'Filters'),
      backTooltip: copy.back,
      onBack: onBack,
      action: LayoutBuilder(
        builder: (context, box) {
          final reset = OutlinedButton(
            key: const Key('history-filter-reset'),
            onPressed: onReset,
            child: Text(copy.text('Đặt lại', 'Reset')),
          );
          final apply = FilledButton(
            key: const Key('history-filter-apply'),
            onPressed: onApply,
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
      children: children,
    ),
  );
}
