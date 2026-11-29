import 'dart:io';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import '../test/driver_api_fixture.dart';
import '../test/phase1_refund_rfid_test.dart' as phase;
import '../test/top_up_invoice_api_test.dart' as invoice;
import '../test/top_up_invoice_flow_test.dart' show invoiceFlowFixture;
import 'capture_phase2_test.dart' show capture;

void main() {
  const output = String.fromEnvironment('POWERME_INVOICE_CAPTURE');
  const fonts = String.fromEnvironment('POWERME_PREVIEW_FONTS');
  for (final language in AppLanguage.values) {
    for (final (width, scale) in [(390.0, 1.0), (320.0, 2.0)]) {
      testWidgets('invoice capture ${language.name} $width/$scale', (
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
        var invoiceStatus = 'issued';
        var paymentStatus = 'credited';
        final fixture = invoiceFlowFixture(
          detail: (_) async => reply(200, {
            ...invoice.topUpReceipt(status: paymentStatus),
            if (paymentStatus == 'refunded') 'refund_status': 'done',
            'invoice': {
              ...invoice.invoiceChild(status: invoiceStatus),
              if (invoiceStatus == 'issued') 'invoice_no': 'C26TSE-358973',
              if (invoiceStatus == 'issued')
                'issued_at': '2026-11-29T02:10:00Z',
            },
          }),
        );
        final key = GlobalKey();
        await phase.signIn(tester, fixture, language, boundaryKey: key);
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
        final router = phase.container(tester).read(routerProvider);
        router.go('/credit/top-ups/${invoice.topUpId}');
        await tester.pumpAndSettle();
        final prefix = '$output/${width.toInt()}-${language.name}';
        await capture(tester, key, '$prefix-top.png');
        await phase.visible(tester, 'open-invoice-pdf');
        expect(
          tester.getSize(find.byKey(const Key('open-invoice-pdf'))).height,
          greaterThanOrEqualTo(48),
        );
        await capture(tester, key, '$prefix-invoice.png');
        await phase.visible(tester, 'refresh-top-up-detail');
        await capture(tester, key, '$prefix-details.png');
        if (width == 390 && language == AppLanguage.vietnamese) {
          for (final status in ['requested', 'failed']) {
            invoiceStatus = status;
            await phase.tap(tester, 'refresh-top-up-detail');
            await tester.scrollUntilVisible(
              find.text('Hóa đơn điện tử'),
              -250,
              scrollable: find.byType(Scrollable).first,
            );
            await tester.ensureVisible(find.text('Hóa đơn điện tử'));
            await tester.pumpAndSettle();
            expect(find.byKey(const Key('open-invoice-pdf')), findsNothing);
            await capture(tester, key, '$prefix-$status.png');
          }
          paymentStatus = 'refunded';
          await phase.tap(tester, 'refresh-top-up-detail');
          await phase.visible(tester, 'refresh-top-up-detail');
          await capture(tester, key, '$prefix-refund-recorded.png');
        }
        expect(tester.takeException(), isNull);
      });
    }
  }
}
