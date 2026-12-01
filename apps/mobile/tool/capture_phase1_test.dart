import 'dart:io';
import 'dart:ui' as ui;

import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import '../test/driver_api_fixture.dart';
import '../test/phase1_refund_rfid_test.dart' as phase;

void main() {
  const output = String.fromEnvironment('POWERME_PHASE1_CAPTURE');
  const fonts = String.fromEnvironment('POWERME_PREVIEW_FONTS');
  for (final (language, width, scale) in [
    (AppLanguage.vietnamese, 390.0, 1.0),
    (AppLanguage.vietnamese, 320.0, 2.0),
    (AppLanguage.english, 320.0, 2.0),
  ]) {
    for (final scenario in [
      'absent',
      'requested',
      'failed',
      'done',
      'blocking',
      'held',
    ]) {
      testWidgets('Phase 1 capture ${language.name} $scenario', (tester) async {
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
        final credit = scenario == 'blocking' || scenario == 'held';
        final api = phase.fixture(
          (r) async => switch (r.path) {
            'credit' => reply(
              200,
              phase.credit(
                unresolved: 2,
                blocking: scenario == 'blocking' ? 1 : 0,
              ),
            ),
            'billing/top-ups/31' => reply(200, {
              ...phase.order(),
              if (scenario != 'absent') 'refund_status': scenario,
            }),
            _ => throw StateError('Unexpected ${r.path}'),
          },
          overrideCredit: credit,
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
        if (credit) {
          await phase.tap(tester, 'nav-credit');
          if (scale > 1) {
            await tester.ensureVisible(
              find.text(
                language == AppLanguage.vietnamese
                    ? 'Phiên RFID chưa quyết toán: 2'
                    : 'RFID sessions awaiting settlement: 2',
              ),
            );
          }
        } else {
          await phase.openTopUp(tester);
          await phase.tap(tester, 'top-up-create');
        }
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        final boundary =
            boundaryKey.currentContext!.findRenderObject()!
                as RenderRepaintBoundary;
        boundary.markNeedsPaint();
        await tester.pump();
        await tester.runAsync(() async {
          final image = await boundary.toImage(pixelRatio: 1);
          final data = await image.toByteData(format: ui.ImageByteFormat.png);
          image.dispose();
          final file = File(
            '$output/${width.toInt()}-${scale.toInt()}x-${language.name}-$scenario.png',
          );
          await file.parent.create(recursive: true);
          await file.writeAsBytes(data!.buffer.asUint8List());
        });
      });
    }
  }
}
