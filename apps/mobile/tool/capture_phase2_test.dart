import 'dart:io';
import 'dart:ui' as ui;
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import '../test/driver_api_fixture.dart';
import '../test/phase1_refund_rfid_test.dart' as phase;
import '../test/phase2_profile_api_test.dart' show personal;

void main() {
  const output = String.fromEnvironment('POWERME_PHASE2_CAPTURE');
  const fonts = String.fromEnvironment('POWERME_PREVIEW_FONTS');
  for (final (language, width, scale) in [
    (AppLanguage.vietnamese, 390.0, 1.0),
    (AppLanguage.english, 320.0, 2.0),
  ]) {
    testWidgets('Phase 2 bounded render ${language.name}', (tester) async {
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
      final api = phase.fixture(
        (r) async => reply(200, personal(name: 'Nguyễn Minh Anh')),
      );
      final boundaryKey = GlobalKey();
      await phase.signIn(tester, api, language, boundaryKey: boundaryKey);
      await tester.runAsync(() async {
        for (final asset in [
          'powerme-master-icon.png',
          'powerme-wordmark.png',
          'powerme-master-lockup.png',
          'powerme-secondary-icon.png',
        ]) {
          await precacheImage(
            AssetImage('assets/brand/$asset'),
            boundaryKey.currentContext!,
          );
        }
      });
      await phase.tap(tester, 'nav-account');
      await phase.tap(tester, 'edit-profile');
      await capture(
        tester,
        boundaryKey,
        '$output/${width.toInt()}-profile.png',
      );
      final phone = find.byKey(const Key('profile-phone'));
      await tester.ensureVisible(phone);
      await tester.showKeyboard(phone);
      tester.view.viewInsets = const FakeViewPadding(bottom: 320);
      addTearDown(tester.view.resetViewInsets);
      await tester.pumpAndSettle();
      await phase.visible(tester, 'profile-save');
      await tester.pumpAndSettle();
      final save = find.byKey(const Key('profile-save'));
      expect(tester.getSize(save).height, greaterThanOrEqualTo(48));
      expect(save.hitTestable(), findsOneWidget);
      if (language == AppLanguage.english) {
        await capture(tester, boundaryKey, '$output/320-profile-keyboard.png');
      }
      tester.view.resetViewInsets();
      tester.testTextInput.hide();
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.arrow_back_rounded));
      await tester.pumpAndSettle();
      await phase.tap(tester, 'logout');
      await phase.tap(tester, 'logout-all-option');
      expect(
        find.textContaining(
          language == AppLanguage.english
              ? 'including this one'
              : 'kể cả máy này',
        ),
        findsOneWidget,
      );
      if (language == AppLanguage.english) {
        await capture(
          tester,
          boundaryKey,
          '$output/320-logout-all-confirm.png',
        );
      }
      expect(tester.takeException(), isNull);
    });
  }
}

Future<void> capture(WidgetTester tester, GlobalKey key, String path) async {
  await tester.pumpAndSettle();
  final boundary =
      key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  boundary.markNeedsPaint();
  await tester.pump();
  await tester.runAsync(() async {
    final image = await boundary.toImage(pixelRatio: 1);
    final data = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    final file = File(path);
    await file.parent.create(recursive: true);
    await file.writeAsBytes(data!.buffer.asUint8List());
  });
}
