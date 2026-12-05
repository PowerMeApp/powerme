import 'package:driver_app/features/payments/application/charging_credit_controller.dart';
import 'package:driver_app/features/payments/domain/charging_credit.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'credit_ledger_filter_test.dart' as ledger;
import 'phase1_refund_rfid_test.dart' as phase;
import 't230_render_test.dart' show capture;
import '../tool/capture_t146_sessions_test.dart' show loadFonts;

void main() {
  for (final language in AppLanguage.values) {
    for (final width in [320.0, 390.0]) {
      for (final scale in [1.0, 2.0]) {
        testWidgets(
          'equal credit tiles ${language.name} $width/$scale select bottom choices',
          (tester) async {
            phase.layout(tester, width, scale);
            if (const String.fromEnvironment(
              'POWERME_PREVIEW_FONTS',
            ).isNotEmpty) {
              await tester.runAsync(loadFonts);
            }
            final semantics = tester.ensureSemantics();
            try {
              final boundary = GlobalKey();
              final api = ledger.filterFixture();
              await ledger.openFilterCredit(
                tester,
                api,
                language: language,
                boundaryKey: boundary,
              );
              final container = phase.container(tester);
              await phase.tap(tester, 'open-credit-filters');
              final sizes = <Size>[];
              final rects = <Rect>[];
              for (final choice in CreditLedgerFilter.values) {
                final tile = ledger.chip(choice);
                await ledger.revealFilterTarget(tester, tile);
                final size = tester.getSize(tile);
                sizes.add(size);
                expect(size.width, greaterThanOrEqualTo(48));
                expect(size.height, greaterThanOrEqualTo(48));
                final text = find.descendant(
                  of: tile,
                  matching: find.byType(Text),
                );
                expect(text, findsOneWidget);
                final label = tester.widget<Text>(text);
                expect(label.maxLines, isNull);
                expect(label.overflow, isNot(TextOverflow.ellipsis));
                final labelRect = tester.getRect(text);
                final tileRect = tester.getRect(tile);
                expect(tileRect.contains(labelRect.topLeft), isTrue);
                expect(
                  tileRect.contains(
                    labelRect.bottomRight - const Offset(.01, .01),
                  ),
                  isTrue,
                );
                expect(tester.takeException(), isNull);
              }
              for (final size in sizes) {
                expect(size.width, closeTo(sizes.first.width, .01));
                expect(size.height, closeTo(sizes.first.height, .01));
              }
              for (final choice in CreditLedgerFilter.values) {
                rects.add(tester.getRect(ledger.chip(choice)));
              }
              if (scale == 1) {
                expect(rects[0].top, closeTo(rects[1].top, .01));
                expect(rects[0].right, lessThan(rects[1].left));
              } else {
                expect(rects[0].left, closeTo(rects[1].left, .01));
                expect(rects[0].bottom, lessThan(rects[1].top));
              }
              for (final choice in [
                CreditLedgerFilter.refunds,
                CreditLedgerFilter.adjustments,
                CreditLedgerFilter.reservationFees,
              ]) {
                final appliedBefore = container.read(
                  creditLedgerFilterProvider,
                );
                await ledger.revealFilterTarget(tester, ledger.chip(choice));
                await tester.tap(ledger.chip(choice));
                await tester.pumpAndSettle();
                expect(
                  tester
                      .getSemantics(ledger.chip(choice))
                      .flagsCollection
                      .isSelected
                      .toBoolOrNull(),
                  isTrue,
                );
                expect(
                  tester
                      .getSemantics(ledger.chip(choice))
                      .flagsCollection
                      .isInMutuallyExclusiveGroup,
                  isTrue,
                );
                expect(
                  find.descendant(
                    of: ledger.chip(choice),
                    matching: find.byIcon(Icons.check_rounded),
                  ),
                  findsOneWidget,
                );
                expect(
                  container.read(creditLedgerFilterProvider),
                  appliedBefore,
                );
                await phase.tap(tester, 'history-filter-apply');
                expect(container.read(creditLedgerFilterProvider), choice);
                await phase.tap(tester, 'open-credit-filters');
              }
              if (language == AppLanguage.vietnamese) {
                await ledger.revealFilterTarget(
                  tester,
                  ledger.chip(CreditLedgerFilter.refunds),
                );
                await capture(
                  tester,
                  boundary,
                  'credit-tiles-vi-${width.toInt()}-${(scale * 100).toInt()}',
                );
                await ledger.revealFilterTarget(
                  tester,
                  ledger.chip(CreditLedgerFilter.reservationFees),
                );
                await capture(
                  tester,
                  boundary,
                  'credit-tiles-bottom-vi-${width.toInt()}-${(scale * 100).toInt()}',
                );
              }
              await phase.tap(tester, 'history-filter-reset');
              await phase.tap(tester, 'history-filter-apply');
              expect(
                container.read(creditLedgerFilterProvider),
                CreditLedgerFilter.all,
              );
              expect(
                find.byKey(const Key('history-filter-apply')),
                findsNothing,
              );
              expect(tester.takeException(), isNull);
            } finally {
              semantics.dispose();
            }
          },
        );
      }
    }
  }
}
