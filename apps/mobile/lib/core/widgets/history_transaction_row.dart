import 'package:flutter/material.dart';
import '../theme/powerme_theme.dart';

class HistoryTransactionRow extends StatelessWidget {
  const HistoryTransactionRow({
    super.key,
    required this.title,
    required this.subtitle,
    required this.amount,
    required this.icon,
    required this.onTap,
    this.secondary,
    this.incoming = false,
  });
  final String title, subtitle, amount;
  final IconData icon;
  final VoidCallback? onTap;
  final Widget? secondary;
  final bool incoming;
  @override
  Widget build(BuildContext context) => Card(
    margin: const EdgeInsets.only(bottom: 10),
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final narrow =
                constraints.maxWidth < 300 ||
                MediaQuery.textScalerOf(context).scale(14) > 20;
            final money = Text(
              amount,
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                color: incoming ? PowerMeColors.teal : PowerMeColors.gold,
              ),
            );
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(icon, color: PowerMeColors.teal),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            title,
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                          Text(
                            subtitle,
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                          if (narrow) money,
                        ],
                      ),
                    ),
                    if (!narrow) ...[
                      const SizedBox(width: 8),
                      Flexible(child: money),
                    ],
                    if (onTap != null) const Icon(Icons.chevron_right),
                  ],
                ),
                ?secondary,
              ],
            );
          },
        ),
      ),
    ),
  );
}
