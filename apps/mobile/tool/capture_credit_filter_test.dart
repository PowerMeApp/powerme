import 'dart:io';
import 'package:driver_app/features/payments/domain/charging_credit.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import '../test/credit_ledger_filter_test.dart' as filters;
import '../test/phase1_refund_rfid_test.dart' as phase;
import 'capture_phase2_test.dart' show capture;

void main() {
  const output = String.fromEnvironment('POWERME_FILTER_CAPTURE');
  const fonts = String.fromEnvironment('POWERME_PREVIEW_FONTS');
  for (final language in AppLanguage.values) {
    for (final (width, scale) in [(390.0, 1.0), (320.0, 2.0)]) {
      testWidgets('credit filters ${language.name} $width/$scale', (
        tester,
      ) async {
        expect(output, isNotEmpty);
        expect(fonts, isNotEmpty);
        await tester.runAsync(() async {
          for (final family in ['Roboto', 'Ahem']) {
            final loader = FontLoader(family);
            for (final weight in ['regular', 'medium', 'bold']) {
              loader.addFont(
                File(
                  '$fonts/roboto-$weight.ttf',
                ).readAsBytes().then(ByteData.sublistView),
              );
            }
            await loader.load();
          }
          await (FontLoader('MaterialIcons')..addFont(
                File(
                  '$fonts/materialicons-regular.otf',
                ).readAsBytes().then(ByteData.sublistView),
              ))
              .load();
        });
        phase.layout(tester, width, scale);
        tester.view.padding = const FakeViewPadding(top: 24, bottom: 24);
        addTearDown(tester.view.resetPadding);
        final pages = {
          1: [
            ...filters.mixedFilterEntries(),
            for (var id = 120; id > 109; id--)
              filters.filterEntry(id, 'adjustment', id),
          ],
        };
        final fixture = filters.filterFixture(total: 21, pages: pages);
        final key = GlobalKey();
        await filters.openFilterCredit(
          tester,
          fixture,
          language: language,
          boundaryKey: key,
        );
        await tester.runAsync(() async {
          for (final asset in [
            'powerme-master-icon.png',
            'powerme-wordmark.png',
            'powerme-master-lockup.png',
            'powerme-secondary-icon.png',
          ]) {
            await precacheImage(
              AssetImage('assets/brand/$asset'),
              key.currentContext!,
            );
          }
        });
        final heading = find.text(
          language == AppLanguage.english
              ? 'Credit transactions'
              : 'Giao dịch tín dụng',
        );
        final prefix = '$output/${width.toInt()}-${language.name}';
        for (final selected in CreditLedgerFilter.values) {
          await filters.selectFilter(tester, selected);
          await filters.revealFilterTarget(tester, heading);
          await tester.pumpAndSettle();
          for (final filter in CreditLedgerFilter.values) {
            expect(
              tester.getSize(filters.chip(filter)).height,
              greaterThanOrEqualTo(48),
            );
          }
          await capture(tester, key, '$prefix-${selected.name}.png');
        }
        pages[1] = [
          for (var id = 120; id > 100; id--)
            filters.filterEntry(id, 'adjustment', id),
        ];
        await filters.selectFilter(tester, CreditLedgerFilter.topUps);
        await phase.tap(tester, 'refresh-credit-ledger');
        await filters.revealFilterTarget(tester, heading);
        await tester.pumpAndSettle();
        await capture(tester, key, '$prefix-empty-loaded.png');
        expect(
          fixture.requests.where((r) => r.path == 'credit/transactions'),
          hasLength(2),
        );
        expect(tester.takeException(), isNull);
      });
    }
  }
}
