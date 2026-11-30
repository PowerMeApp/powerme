import 'package:driver_app/core/api/charging_estimate_json.dart';
import 'package:driver_app/core/domain/charging_estimate.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/core/widgets/charging_estimate_readout.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> timeLeftJson({
  String kind = 'limit',
  String target = 'charging_end',
}) => {
  'kind': kind,
  'target': target,
  'min_minutes': 10,
  'max_minutes': 15,
  'estimate_minutes': 12,
  'computed_at': '2026-11-29T02:00:00.000Z',
  'quality': 'uncalibrated',
  'sample_count': kind == 'history' ? 8 : 0,
  'reason': null,
  'basis': 'received_clock_duration_limit',
  'fallback_reasons': <String>[],
  'connector_available': false,
  if (target == 'bulk_soc') 'target_soc': 80,
};
Map<String, dynamic> arrivalJson({String source = 'brief_in_use'}) => {
  'min_minutes': 2.2,
  'max_minutes': 7.8,
  'source': source,
  'computed_at': '2026-11-29T02:00:00.000Z',
};
void main() {
  test(
    'equal ranges and fractional arrival are formatted without countdown math',
    () {
      const vi = AppCopy(AppLanguage.vietnamese);
      const en = AppCopy(AppLanguage.english);
      expect(estimateRange(0, 0, vi), 'Khoảng 0 phút');
      expect(estimateRange(0, 0, en), 'About 0 min');
      expect(estimateRange(5, 5, en), 'About 5 min');
      expect(estimateRange(2.2, 7.8, en), 'About 0–10 min');
    },
  );
  testWidgets('old-server wait stays labelled with unknown source', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ArrivalWaitReadout(
            estimate: null,
            legacyMinutes: 6,
            copy: const AppCopy(AppLanguage.english),
          ),
        ),
      ),
    );
    expect(find.text('Estimated wait: About 5–10 min'), findsOneWidget);
    expect(find.text('Estimate source unknown'), findsNothing);
    await tester.tap(find.text('Estimated wait: About 5–10 min'));
    await tester.pump();
    expect(find.text('Estimate source unknown'), findsOneWidget);
    expect(find.textContaining('history'), findsNothing);
    expect(find.textContaining('Updated'), findsNothing);
  });
  test('nullable extension keeps old responses unknown', () {
    expect(decodeTimeLeft(null), isNull);
    expect(decodeArrivalWait(null), isNull);
  });
  test('preserves sources, milestone, evidence and server clocks', () {
    for (final kind in ['limit', 'history', 'soc_curve']) {
      final e = decodeTimeLeft(
        timeLeftJson(
          kind: kind,
          target: kind == 'soc_curve' ? 'bulk_soc' : 'charging_end',
        ),
      )!;
      expect(e.kind.name, kind == 'soc_curve' ? 'socCurve' : kind);
      expect(e.minMinutes, 10);
      expect(e.maxMinutes, 15);
      expect(e.computedAt, DateTime.utc(2026, 11, 29, 2));
      expect(e.target == EstimateTarget.bulkSoc, kind == 'soc_curve');
    }
    final wait = decodeArrivalWait(arrivalJson(source: 'time_left_history'))!;
    expect(wait.source, ArrivalWaitSource.history);
    expect(wait.minMinutes, 2.2);
    expect(wait.maxMinutes, 7.8);
  });
  test('unknown future sources cannot publish numeric forecasts', () {
    final e = decodeTimeLeft({...timeLeftJson(), 'kind': 'future'})!;
    expect(e.kind, EstimateKind.unknown);
    expect(e.minMinutes, isNull);
    expect(decodeTimeLeft({...timeLeftJson(), 'target': 'future'}), isNull);
    final w = decodeArrivalWait(arrivalJson(source: 'future'))!;
    expect(w.source, ArrivalWaitSource.unknown);
    expect(w.maxMinutes, isNull);
  });
  for (final patch in <Map<String, dynamic>>[
    {'min_minutes': -1},
    {'min_minutes': 16},
    {'min_minutes': 2.2},
    {'max_minutes': double.infinity},
    {'max_minutes': null},
    {'sample_count': -1},
    {'computed_at': '2026-11-29'},
    {'computed_at': 'nonsense'},
    {
      'fallback_reasons': [5],
    },
    {'connector_available': true},
    {'target': 'bulk_soc', 'target_soc': null},
  ]) {
    test('rejects unsafe estimate $patch', () {
      expect(decodeTimeLeft({...timeLeftJson(), ...patch}), isNull);
    });
  }
  for (final patch in <Map<String, dynamic>>[
    {'min_minutes': -1},
    {'max_minutes': 1},
    {'max_minutes': double.nan},
    {'computed_at': '2026-11-29'},
    {'min_minutes': null},
  ]) {
    test('rejects unsafe arrival $patch', () {
      expect(decodeArrivalWait({...arrivalJson(), ...patch}), isNull);
    });
  }
  for (final language in AppLanguage.values) {
    for (final width in [320.0, 390.0]) {
      for (final scale in [1.0, 2.0]) {
        testWidgets('estimate semantics/layout $language $width $scale', (
          tester,
        ) async {
          await tester.binding.setSurfaceSize(Size(width, 844));
          tester.platformDispatcher.textScaleFactorTestValue = scale;
          addTearDown(() async {
            tester.platformDispatcher.clearTextScaleFactorTestValue();
            await tester.binding.setSurfaceSize(null);
          });
          final copy = AppCopy(language);
          final en = language == AppLanguage.english;
          await tester.pumpWidget(
            MaterialApp(
              theme: powerMeTheme(),
              home: Scaffold(
                body: SingleChildScrollView(
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        TimeLeftReadout(
                          estimate: decodeTimeLeft(
                            timeLeftJson(kind: 'soc_curve', target: 'bulk_soc'),
                          ),
                          copy: copy,
                        ),
                        ArrivalWaitReadout(
                          estimate: decodeArrivalWait(arrivalJson()),
                          copy: copy,
                        ),
                        TimeLeftReadout(estimate: null, copy: copy),
                        TimeLeftReadout(
                          estimate: decodeTimeLeft({
                            ...timeLeftJson(),
                            'kind': 'unknown',
                            'quality': 'unknown',
                            'min_minutes': null,
                            'max_minutes': null,
                          }),
                          copy: copy,
                        ),
                        TimeLeftReadout(
                          estimate: decodeTimeLeft(timeLeftJson()),
                          copy: copy,
                          usable: false,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          );
          final semantics = tester.ensureSemantics();
          try {
            final bulk = find.byType(TimeLeftReadout).first;
            final arrival = find.byType(ArrivalWaitReadout);
            Finder toggle(Finder parent) => find.descendant(
              of: parent,
              matching: find.byKey(const Key('estimate-disclosure-toggle')),
            );
            Future<void> flip(Finder parent) async {
              final target = toggle(parent);
              await Scrollable.ensureVisible(
                tester.element(target),
                alignment: .2,
              );
              await tester.pumpAndSettle();
              expect(target.hitTestable(), findsOneWidget);
              expect(tester.getSize(target).height, greaterThanOrEqualTo(48));
              await tester.tap(target);
              await tester.pump();
            }

            expect(
              find.textContaining(en ? 'To 80% battery' : 'Đến mốc pin 80%'),
              findsOneWidget,
            );
            expect(
              find.textContaining(
                en ? 'Time left unknown' : 'Chưa rõ thời gian còn lại',
              ),
              findsNWidgets(3),
            );
            expect(
              find.byKey(const Key('estimate-disclosure-details')),
              findsNothing,
            );
            expect(find.textContaining('29/11/2026'), findsNothing);
            expect(
              tester.getSemantics(toggle(bulk)),
              isSemantics(
                isButton: true,
                hasExpandedState: true,
                isExpanded: false,
                hasTapAction: true,
              ),
            );
            await flip(bulk);
            expect(
              tester.getSemantics(toggle(bulk)),
              isSemantics(isExpanded: true, hasExpandedState: true),
            );
            expect(
              find.textContaining(
                en ? 'not charging end' : 'không phải kết thúc sạc',
              ),
              findsOneWidget,
            );
            expect(find.textContaining('29/11/2026'), findsOneWidget);
            await flip(bulk);
            expect(
              find.textContaining(
                en ? 'not charging end' : 'không phải kết thúc sạc',
              ),
              findsNothing,
            );
            expect(
              find.textContaining(en ? 'About 0–10 min' : 'Khoảng 0–10 phút'),
              findsOneWidget,
            );
            await flip(arrival);
            expect(
              find.textContaining(
                en ? 'Status-based assumption' : 'Giả định theo trạng thái',
              ),
              findsOneWidget,
            );
            await flip(arrival);
            final unknown = find.byType(TimeLeftReadout).at(1);
            await flip(unknown);
            expect(
              find.text(
                en ? 'Estimate source unknown' : 'Chưa rõ nguồn ước tính',
              ),
              findsOneWidget,
            );
            await flip(unknown);
            await tester.pump(const Duration(minutes: 1));
            expect(
              find.textContaining(en ? 'About 10–15 min' : 'Khoảng 10–15 phút'),
              findsOneWidget,
            );
            expect(tester.takeException(), isNull);
          } finally {
            semantics.dispose();
          }
        });
      }
    }
  }
}
