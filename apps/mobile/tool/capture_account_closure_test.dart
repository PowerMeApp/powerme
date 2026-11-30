import 'dart:io';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import '../test/account_closure_api_test.dart' show preview, receipt;
import '../test/driver_api_fixture.dart';
import '../test/phase1_refund_rfid_test.dart' as phase;
import 'capture_phase2_test.dart' show capture;

void main() {
  const output = String.fromEnvironment('POWERME_CLOSURE_CAPTURE');
  const fonts = String.fromEnvironment('POWERME_PREVIEW_FONTS');
  for (final language in AppLanguage.values) {
    for (final (width, scale) in [(390.0, 1.0), (320.0, 2.0)]) {
      testWidgets('closure capture ${language.name} $width/$scale', (
        tester,
      ) async {
        expect(output, isNotEmpty);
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
        final key = GlobalKey();
        final api = phase.fixture(
          (r) async => reply(200, r.method == 'GET' ? preview() : receipt()),
        );
        await phase.signIn(tester, api, language, boundaryKey: key);
        await tester.runAsync(() async {
          await precacheImage(
            const AssetImage('assets/brand/powerme-master-lockup.png'),
            key.currentContext!,
          );
          await precacheImage(
            const AssetImage('assets/brand/powerme-wordmark.png'),
            key.currentContext!,
          );
        });
        await phase.tap(tester, 'nav-account');
        await phase.tap(tester, 'open-account-closure');
        final prefix = '$output/${width.toInt()}-${language.name}';
        await capture(tester, key, '$prefix-preview.png');
        await phase.tap(tester, 'closure-waive');
        await phase.visible(tester, 'closure-waive-consent');
        expect(
          tester.getSize(find.byKey(const Key('closure-waive-consent'))).height,
          greaterThanOrEqualTo(48),
        );
        await capture(tester, key, '$prefix-consent.png');
        await phase.tap(tester, 'closure-waive-consent');
        await phase.tap(tester, 'closure-continue');
        await capture(tester, key, '$prefix-confirm.png');
        await phase.tap(tester, 'closure-confirm');
        await capture(tester, key, '$prefix-receipt.png');
        await phase.visible(tester, 'closure-login');
        await capture(tester, key, '$prefix-receipt-bottom.png');
        expect(tester.takeException(), isNull);
      });
    }
  }
}
