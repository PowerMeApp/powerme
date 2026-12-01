import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import '../test/support/ui_consistency_fixture.dart';
import '../test/support/charge_modes_fixture.dart';
import '../test/driver_api_fixture.dart';
import '../test/driver_charge_modes_test.dart' show tapChargeKey;
import '../test/scanner_platform_fake.dart';

void main() {
  for (final (width, scale, language, label) in [
    (390.0, 1.0, AppLanguage.vietnamese, '390-vi'),
    (320.0, 2.0, AppLanguage.english, '320-en-2x'),
  ]) {
    testWidgets('font-ready approved UI $label', (tester) async {
      const fonts = String.fromEnvironment('POWERME_PREVIEW_FONTS');
      const output = String.fromEnvironment('UI_CONFIRM_CAPTURE');
      expect(fonts, isNotEmpty);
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
      tester.view.physicalSize = Size(width, 844);
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = scale;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      final previous = MobileScannerPlatform.instance;
      final scanner = ScannerPlatformFake();
      MobileScannerPlatform.instance = scanner;
      addTearDown(() => MobileScannerPlatform.instance = previous);
      final key = GlobalKey();
      final charging = ChargeModesFixture();
      final container = await mountConsistencyApp(
        tester,
        boundaryKey: key,
        language: language,
        chargeFixture: charging,
        intercept: (request) async {
          if (request.path == 'vehicle-models') {
            return reply(200, {
              'items': [picturedLeaf, vf8],
            });
          }
          if (request.path == 'me') {
            return reply(
              200,
              account(
                vehicles: [
                  ownVehicle(),
                  ownVehicle(
                    id: '10',
                    plate: '30A-123.45',
                    model: vf8,
                    isDefault: false,
                  ),
                ],
              ),
            );
          }
          return null;
        },
      );
      final router = container.read(routerProvider);
      Future<void> capture(String name, {Finder? target}) async {
        if (target != null) {
          await tester.ensureVisible(target);
          await tester.pumpAndSettle();
        }
        final boundary =
            key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        void repaint(RenderObject object) {
          object.visitChildren(repaint);
          object.markNeedsPaint();
        }

        repaint(boundary);
        await tester.pump(const Duration(milliseconds: 16));
        expect(tester.takeException(), isNull, reason: name);
        await tester.runAsync(() async {
          final image = await boundary.toImage();
          final data = await image.toByteData(format: ui.ImageByteFormat.png);
          final file = File('$output/$label/$name.png');
          await file.parent.create(recursive: true);
          await file.writeAsBytes(data!.buffer.asUint8List());
          image.dispose();
        });
      }

      Future<void> go(String path) async {
        router.go(path);
        await tester.pumpAndSettle();
      }

      await container
          .read(discoveryContextProvider.notifier)
          .locate(shareOriginWithPowerMe: true);
      await tester.pumpAndSettle();
      await capture(
        'suggestion-gps-gap',
        target: find.byKey(const Key('open-discovery-origin')),
      );
      for (final (path, name) in [
        ('/profile', 'account-root'),
        ('/credit', 'credit-root'),
        ('/history', 'history-root'),
      ]) {
        await go(path);
        await capture(name);
      }
      await go('/vehicles/new');
      await capture('catalog');
      await capture(
        'catalog-plate-next',
        target: find.byKey(const Key('vehicle-save')),
      );
      await go('/vehicles/10/manage');
      await tapChargeKey(tester, 'select-10');
      await capture('default-sheet');
      await capture(
        'default-sheet-actions',
        target: find.byKey(const Key('cancel-default-vehicle')),
      );
      await tapChargeKey(tester, 'cancel-default-vehicle');
      await go('/scan');
      scanner.emit('powerme:connector:PM-T96/2');
      await tester.pumpAndSettle();
      await tapChargeKey(tester, 'charge-mode-cost');
      await capture(
        'money-presets',
        target: find.byKey(const Key('charge-preset-150000')),
      );
    });
  }
}
