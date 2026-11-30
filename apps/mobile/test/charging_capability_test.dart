import 'dart:io';
import 'package:flutter/services.dart';
import '../tool/capture_phase2_test.dart' show capture;
import 'package:driver_app/core/api/charging_capability_json.dart';
import 'package:driver_app/core/domain/charging_capability.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/core/widgets/charging_capability_readout.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const modelJson = {
  'code': 'RHDC120K-YJ-EU',
  'vendor': 'Ruihua',
  'series': 'YJ-EU',
  'min_voltage_v': 200,
  'max_voltage_v': 1000,
  'max_current_a': 200,
};
const fitJson = {
  'compatible': true,
  'effective_kw': 50,
  'limited_by': 'vehicle',
};
const evJson = {
  'max_voltage_v': 450,
  'max_current_a': 300,
  'max_power_kw': 150,
  'battery_capacity_kwh': 75,
  'energy_needed_kwh': 52.5,
  'soc_at_report': 30,
  'soc_now': 42,
  'full_soc': 100,
  'bulk_soc': 80,
  'reported_at': '2026-11-29T08:00:01Z',
};
const evFitJson = {
  'voltage_ok': true,
  'effective_kw': 90,
  'limited_by': 'charger',
  'est_minutes_to_bulk': 19,
  'est_minutes_to_full': 29,
};

void main() {
  test(
    'missing null partial and malformed extensions degrade independently',
    () {
      for (final raw in [null, false, 7, 'bad', <Object>[]]) {
        expect(decodeChargerModel(raw), isNull);
        expect(decodeVehicleFit(raw), isNull);
        expect(decodeEvInfo(raw), isNull);
        expect(decodeEvFit(raw), isNull);
      }
      expect(decodeEvInfo(<String, dynamic>{})!.bulkSoc, isNull);
      for (final key in ['min_voltage_v', 'max_voltage_v', 'max_current_a']) {
        final m = decodeChargerModel({key: 200.5})!;
        expect([
          m.minVoltageV,
          m.maxVoltageV,
          m.maxCurrentA,
        ], everyElement(isNull));
      }
      final fractional = decodeEvInfo({
        'max_voltage_v': 450.5,
        'max_current_a': 300.5,
        'bulk_soc': 79.5,
        'full_soc': 99.5,
        'soc_at_report': 30.5,
      })!;
      expect([
        fractional.maxVoltageV,
        fractional.maxCurrentA,
        fractional.bulkSoc,
        fractional.fullSoc,
        fractional.socAtReport,
      ], everyElement(isNull));
      expect(decodeEvFit(evFitJson)!.estMinutesToFull, 29);
      expect(decodeEvFit({'est_minutes_to_full': 0})!.estMinutesToFull, 0);
      expect(
        decodeEvFit({'est_minutes_to_full': 1.5})!.estMinutesToFull,
        isNull,
      );
      expect(decodeEvFit(<String, dynamic>{})!.voltageOk, isNull);
      for (final bad in [
        -1,
        double.nan,
        double.infinity,
        9007199254740992,
        '50',
        true,
      ]) {
        final fit = decodeEvFit({
          'effective_kw': bad,
          'voltage_ok': false,
          'est_minutes_to_bulk': 0,
        })!;
        expect(fit.effectiveKw, isNull);
        expect(fit.voltageOk, false);
        expect(fit.estMinutesToBulk, 0);
        final m = decodeChargerModel({'max_current_a': bad, 'code': 'D1'})!;
        expect(m.code, 'D1');
        expect(m.maxCurrentA, isNull);
      }
      for (final bad in [-1, 79.5, 101, double.nan, '0', true]) {
        final info = decodeEvInfo({
          'soc_now': bad,
          'soc_at_report': 30,
          'bulk_soc': 80,
        })!;
        expect(info.socNow, isNull);
        expect(info.socAtReport, 30);
        expect(info.bulkSoc, 80);
      }
      for (final bad in [-1, 1.5, '3', double.infinity]) {
        expect(
          decodeEvFit({'est_minutes_to_bulk': bad})!.estMinutesToBulk,
          isNull,
        );
      }
      final inverted = decodeChargerModel({
        'min_voltage_v': 1000,
        'max_voltage_v': 200,
        'max_current_a': 200,
      })!;
      expect(inverted.minVoltageV, isNull);
      expect(inverted.maxVoltageV, isNull);
      expect(inverted.maxCurrentA, 200);
      expect(
        decodeEvInfo({'reported_at': '2026-02-30T00:00:00Z'})!.reportedAt,
        isNull,
      );
      expect(decodeEvFit({'voltage_ok': 'false'})!.voltageOk, isNull);
    },
  );
  test('contract values zero bounds and future enums without inference', () {
    final info = decodeEvInfo(evJson)!;
    expect(info.socNow, 42);
    expect(info.socAtReport, 30);
    expect(info.reportedAt, DateTime.utc(2026, 11, 29, 8, 0, 1));
    expect(decodeChargerModel(modelJson)!.maxCurrentA, 200);
    for (final v in [0, 100]) {
      expect(decodeEvInfo({'soc_now': v})!.socNow, v);
    }
    expect(
      decodeVehicleFit({
        'effective_kw': 0,
        'limited_by': 'future',
      })!.effectiveKw,
      0,
    );
    expect(
      decodeVehicleFit({'limited_by': 'future'})!.limitedBy,
      CapabilityLimiter.unknown,
    );
    expect(
      decodeEvFit({'limited_by': 7})!.limitedBy,
      CapabilityLimiter.unknown,
    );
    expect(decodeEvFit({'est_minutes_to_bulk': 0})!.estMinutesToBulk, 0);
  });
  for (final language in AppLanguage.values) {
    for (final (width, scale) in [
      (390.0, 1.0),
      (390.0, 2.0),
      (320.0, 1.0),
      (320.0, 2.0),
    ]) {
      testWidgets('disclosures ${language.name} $width/$scale', (tester) async {
        tester.view.physicalSize = Size(width, 1000);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        const output = String.fromEnvironment('POWERME_T205_CAPTURE');
        const fonts = String.fromEnvironment('POWERME_PREVIEW_FONTS');
        final captureThis =
            output.isNotEmpty &&
            ((width == 390 && scale == 1) || (width == 320 && scale == 2));
        final boundary = GlobalKey();
        if (captureThis) {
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
        }
        final copy = AppCopy(language);
        await tester.pumpWidget(
          RepaintBoundary(
            key: boundary,
            child: MaterialApp(
              theme: powerMeTheme(),
              home: MediaQuery(
                data: MediaQueryData(
                  size: Size(width, 1000),
                  textScaler: TextScaler.linear(scale),
                ),
                child: Scaffold(
                  body: SingleChildScrollView(
                    padding: const EdgeInsets.all(20),
                    child: Column(
                      children: [
                        ConnectorCapabilityReadout(
                          copy: copy,
                          model: decodeChargerModel(modelJson),
                          fit: decodeVehicleFit(fitJson),
                        ),
                        EvCapabilityReadout(
                          copy: copy,
                          info: decodeEvInfo({...evJson, 'soc_now': 0}),
                          fit: decodeEvFit({
                            ...evFitJson,
                            'est_minutes_to_bulk': 0,
                          }),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        expect(
          find.text(copy.text('Mức pin: 0%', 'Battery level: 0%')),
          findsOneWidget,
        );
        expect(find.textContaining('200–1000 V'), findsNothing);
        final tiles = find.byType(ExpansionTile);
        expect(tiles, findsNWidgets(2));
        for (var i = 0; i < 2; i++) {
          final title = find.descendant(
            of: tiles.at(i),
            matching: find.text(
              copy.text('Thông số sạc', 'Charging specifications'),
            ),
          );
          await tester.ensureVisible(title);
          expect(
            tester
                .getSize(
                  find
                      .descendant(
                        of: tiles.at(i),
                        matching: find.byType(ListTile),
                      )
                      .first,
                )
                .height,
            greaterThanOrEqualTo(48),
          );
          await tester.tap(title);
          await tester.pumpAndSettle();
        }
        expect(find.textContaining('200–1000 V'), findsOneWidget);
        expect(
          find.text(copy.text('Đã qua 80%', 'Passed 80%')),
          findsOneWidget,
        );
        expect(
          find.text(copy.text('Giới hạn bởi xe', 'Limited by vehicle')),
          findsOneWidget,
        );
        expect(
          find.text(copy.text('Giới hạn bởi trụ', 'Limited by charger')),
          findsOneWidget,
        );
        expect(find.textContaining('90 kW'), findsOneWidget);
        if (captureThis) {
          final scroll = tester
              .state<ScrollableState>(find.byType(Scrollable).first)
              .position;
          scroll.jumpTo(0);
          await tester.pumpAndSettle();
          await capture(
            tester,
            boundary,
            '$output/${language.name}-${width.toInt()}-top.png',
          );
          scroll.jumpTo(scroll.maxScrollExtent);
          await tester.pumpAndSettle();
          await capture(
            tester,
            boundary,
            '$output/${language.name}-${width.toInt()}-bottom.png',
          );
        }
        expect(tester.takeException(), isNull);
      });
    }
  }
  testWidgets('unknown missing target and voltage warning are honest', (
    tester,
  ) async {
    const copy = AppCopy(AppLanguage.english);
    Future<void> show(EvInfo? info, EvFit? fit, {bool live = true}) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: EvCapabilityReadout(
                key: UniqueKey(),
                copy: copy,
                info: info,
                fit: fit,
                live: live,
              ),
            ),
          ),
        ),
      );
      if (find.byType(ExpansionTile).evaluate().isNotEmpty) {
        await tester.tap(find.byType(ExpansionTile));
        await tester.pumpAndSettle();
      }
    }

    await show(null, null);
    expect(find.byType(ExpansionTile), findsNothing);
    await show(
      decodeEvInfo({'soc_at_report': 30}),
      decodeEvFit({...evFitJson, 'limited_by': 'future'}),
    );
    expect(find.textContaining('Battery level'), findsNothing);
    expect(find.textContaining('80%'), findsNothing);
    expect(find.textContaining('29 min'), findsNothing);
    expect(find.textContaining('Limited by'), findsNothing);
    await show(
      decodeEvInfo(evJson),
      decodeEvFit({...evFitJson, 'voltage_ok': false}),
    );
    expect(
      find.text('Vehicle voltage is incompatible with this charger'),
      findsOneWidget,
    );
    expect(find.textContaining('min to'), findsNothing);
    await show(decodeEvInfo(evJson), decodeEvFit(evFitJson), live: false);
    expect(find.textContaining('Battery level'), findsNothing);
    expect(find.textContaining('min to'), findsNothing);
  });
}
