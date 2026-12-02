import 'dart:async';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/stations/data/api_station_repository.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';
import 'package:driver_app/app/router.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;
import 'driver_discovery_fixture.dart';
import 'package:driver_app/features/stations/domain/map_location.dart';
import 'discovery_origin_regression_test.dart' as origin;

const originLocation = MapLocation(10.77, 106.66);

Map<String, Object?> nearestPage({bool legacy = false, bool failed = false}) =>
    {
      ...page(
        failed
            ? []
            : [
                {
                  ...station('31', 'Trạm theo đường bộ'),
                  'road_estimate': {
                    'distance_m': 4200,
                    'duration_s': 700,
                    'computed_at': '2026-11-29T02:00:00Z',
                  },
                },
              ],
        pageSize: 3,
        rankingSource: failed
            ? 'unavailable'
            : legacy
            ? 'brief'
            : 'vietmap_route',
        reason: 'no_soc',
      ),
      if (!legacy) ...{
        'selection_mode': 'road_nearest',
        'candidate_policy': 'nearest_six_by_straight_line',
      },
      if (failed) 'nearest_unavailable_reason': 'provider_unavailable',
    };
Future<void> centeredTap(WidgetTester tester, Finder finder) async {
  if (finder.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      finder,
      160,
      scrollable: find.byType(Scrollable).first,
    );
  }
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await Scrollable.ensureVisible(tester.element(finder), alignment: .5);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  for (final mode in ['blank', 'soc', 'target']) {
    testWidgets('cold $mode submit continues after explicit origin selection', (
      tester,
    ) async {
      final http = origin.fixture(
        intercept: (r) async =>
            r.path == 'stations' && r.uri.queryParameters['sort'] == 'smart'
            ? reply(
                200,
                mode == 'target'
                    ? {
                        ...nearestPage(),
                        'selection_mode': 'smart',
                        'estimate': {'est_range_km': 20},
                        'items': [
                          {
                            ...station('31', 'Trạm theo đường bộ', smart: true),
                            'charge_forecast': {'end_soc_percent': 80.0},
                          },
                        ],
                      }
                    : nearestPage(),
              )
            : null,
      );
      await origin.login(
        tester,
        http,
        origin.TestLocation(() async => originLocation),
      );
      await origin.tap(tester, 'open-suggestions');
      if (mode != 'blank') {
        await tester.enterText(find.byKey(const Key('suggestion-soc')), '30');
      }
      if (mode == 'target') {
        await origin.tap(tester, 'charging-need-details');
        await tester.enterText(
          find.byKey(const Key('suggestion-target')),
          '80',
        );
      }
      await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
      expect(origin.smart(http), isEmpty);
      await origin.tap(tester, 'discovery-use-location');
      expect(origin.smart(http), hasLength(1));
      final query = origin.smart(http).single.uri.queryParameters;
      expect(query['location_consent'], 'true');
      expect(query['soc_percent'], mode == 'blank' ? null : '30.0');
      expect(query['target_soc_percent'], mode == 'target' ? '80.0' : null);
      if (mode == 'target') {
        final target = find.text('Muốn sạc tới: 80%');
        expect(target, findsOneWidget);
        expect(find.text('Muốn sạc tới: 80,0%'), findsNothing);
      }
      expect(
        find.byKey(const Key('suggestion-result-count')).hitTestable(),
        findsOneWidget,
      );
    });
  }
  for (final change in ['dismiss', 'clear', 'logout', 'unmount']) {
    testWidgets('cold pending picker cannot submit after $change', (
      tester,
    ) async {
      final pending = Completer<MapLocation>();
      final http = origin.fixture();
      final container = await origin.login(
        tester,
        http,
        origin.TestLocation(() => pending.future),
      );
      await origin.tap(tester, 'open-suggestions');
      await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
      await tester.tap(find.byKey(const Key('discovery-use-location')));
      await tester.pump();
      switch (change) {
        case 'dismiss':
          Navigator.of(
            tester.element(find.byKey(const Key('discovery-use-location'))),
          ).pop();
        case 'clear':
          container.read(discoveryContextProvider.notifier).clearOrigin();
        case 'logout':
          container.read(authControllerProvider.notifier).signOut();
        case 'unmount':
          await tester.pumpWidget(const SizedBox.shrink());
      }
      await tester.pump();
      pending.complete(originLocation);
      await tester.pumpAndSettle();
      expect(origin.smart(http), isEmpty);
      expect(find.byKey(const Key('suggestion-result-count')), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets('cold submit cancellation never starts a search', (tester) async {
    final http = origin.fixture();
    await origin.login(
      tester,
      http,
      origin.TestLocation(() async => originLocation),
    );
    await origin.tap(tester, 'open-suggestions');
    await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
    await tester.tapAt(const Offset(10, 100));
    await tester.pumpAndSettle();
    expect(origin.smart(http), isEmpty);
    expect(find.byKey(const Key('suggestion-result-count')), findsNothing);
  });
  testWidgets(
    'origin cleared during first query discards late results and consent',
    (tester) async {
      final pending = Completer<void>();
      final http = origin.fixture(
        intercept: (r) async {
          if (r.path != 'stations' ||
              r.uri.queryParameters['sort'] != 'smart') {
            return null;
          }
          await pending.future;
          return reply(200, nearestPage());
        },
      );
      final container = await origin.login(
        tester,
        http,
        origin.TestLocation(() async => originLocation),
      );
      await origin.tap(tester, 'open-discovery-origin');
      await origin.tap(tester, 'discovery-use-location');
      await origin.tap(tester, 'open-suggestions');
      await tester.ensureVisible(find.byKey(const Key('submit-smart-search')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('submit-smart-search')));
      for (var frame = 0; frame < 20 && origin.smart(http).isEmpty; frame++) {
        await tester.pump(const Duration(milliseconds: 10));
      }
      expect(origin.smart(http), hasLength(1));
      container.read(discoveryContextProvider.notifier).clearOrigin();
      await tester.pump();
      pending.complete();
      await tester.pumpAndSettle();
      await container
          .read(discoveryContextProvider.notifier)
          .locate(shareOriginWithPowerMe: true);
      await tester.pumpAndSettle();
      expect(origin.smart(http), hasLength(1));
      expect(find.byKey(const Key('suggestion-result-count')), findsNothing);
      expect(find.byKey(const ValueKey('suggestion-result-31')), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );
  for (final delayed in [false, true]) {
    testWidgets('cold blank submit reveals results delayed=$delayed', (
      tester,
    ) async {
      final response = Completer<void>();
      final http = origin.fixture(
        intercept: (r) async {
          if (r.path != 'stations' ||
              r.uri.queryParameters['sort'] != 'smart') {
            return null;
          }
          if (delayed) await response.future;
          return reply(200, nearestPage());
        },
      );
      await origin.login(
        tester,
        http,
        origin.TestLocation(() async => originLocation),
      );
      await origin.tap(tester, 'open-discovery-origin');
      await origin.tap(tester, 'discovery-use-location');
      await origin.tap(tester, 'open-suggestions');
      expect(origin.smart(http), isEmpty);
      final submit = find.byKey(const Key('submit-smart-search'));
      await tester.ensureVisible(submit);
      await tester.pumpAndSettle();
      await tester.tap(submit);
      await tester.pump();
      if (delayed) {
        await tester.pump(const Duration(milliseconds: 900));
        expect(find.text('Đang tìm trạm phù hợp…'), findsOneWidget);
        response.complete();
      }
      await tester.pumpAndSettle();
      expect(origin.smart(http), hasLength(1));
      expect(
        origin
            .smart(http)
            .single
            .uri
            .queryParameters
            .containsKey('soc_percent'),
        isFalse,
      );
      expect(
        find.byKey(const Key('suggestion-result-count')).hitTestable(),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('suggestion-result-31')).hitTestable(),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    });
  }
  for (final english in [false, true]) {
    testWidgets(
      'submit reveals count once and retry reveals partial results english=$english',
      (tester) async {
        final http = origin.fixture(
          intercept: (r) async =>
              r.path == 'stations' && r.uri.queryParameters['sort'] == 'smart'
              ? reply(200, {
                  ...nearestPage(),
                  'route_coverage': {
                    'candidates': 2,
                    'succeeded': 1,
                    'unavailable': 1,
                    'partial': true,
                  },
                })
              : null,
        );
        final c = await origin.login(
          tester,
          http,
          origin.TestLocation(() async => originLocation),
        );
        if (english) {
          c
              .read(profileControllerProvider.notifier)
              .selectLanguage(AppLanguage.english);
        }
        await tester.pumpAndSettle();
        await origin.tap(tester, 'open-discovery-origin');
        await origin.tap(tester, 'discovery-use-location');
        await origin.tap(tester, 'open-suggestions');
        await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
        final count = find.byKey(const Key('suggestion-result-count'));
        expect(
          find.text(
            english ? 'Found 1 matching station' : 'Tìm thấy 1 trạm phù hợp',
          ),
          findsOneWidget,
        );
        expect(count.hitTestable(), findsOneWidget);
        expect(
          find.textContaining(
            english ? 'Routes for some other stations' : 'Một số trạm khác',
          ),
          findsOneWidget,
        );
        final scroll = tester
            .state<ScrollableState>(find.byType(Scrollable).first)
            .position;
        scroll.jumpTo(0);
        await tester.pumpAndSettle();
        c
            .read(profileControllerProvider.notifier)
            .selectLanguage(
              english ? AppLanguage.vietnamese : AppLanguage.english,
            );
        await tester.pumpAndSettle();
        expect(scroll.pixels, 0);
        await centeredTap(
          tester,
          find.text(english ? 'Cập nhật gợi ý' : 'Update suggestions'),
        );
        expect(origin.smart(http), hasLength(2));
        expect(count.hitTestable(), findsOneWidget);
        await tester.ensureVisible(find.byKey(const Key('suggestion-soc')));
        await tester.enterText(find.byKey(const Key('suggestion-soc')), '30');
        await tester.pumpAndSettle();
        expect(count, findsNothing);
        expect(origin.smart(http), hasLength(2));
        expect(tester.takeException(), isNull);
      },
    );
  }
  for (final english in [false, true]) {
    for (final width in [320.0, 390.0]) {
      for (final scale in [1.0, 2.0]) {
        testWidgets('expanded target label clears clip with value and error '
            'english=$english width=$width scale=$scale', (tester) async {
          final http = origin.fixture();
          final container = await origin.login(
            tester,
            http,
            origin.TestLocation(() async => originLocation),
          );
          await tester.binding.setSurfaceSize(Size(width, 844));
          addTearDown(() => tester.binding.setSurfaceSize(null));
          tester.platformDispatcher.textScaleFactorTestValue = scale;
          addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
          if (english) {
            container
                .read(profileControllerProvider.notifier)
                .selectLanguage(AppLanguage.english);
          }
          await tester.pumpAndSettle();
          await origin.tap(tester, 'open-suggestions');
          final target = find.byKey(const Key('suggestion-target'));
          expect(target, findsNothing);
          await origin.tap(tester, 'charging-need-details');
          expect(tester.widget<TextField>(target).controller!.text, isEmpty);
          final tile = find
              .descendant(
                of: find.byKey(const Key('charging-need-details')),
                matching: find.byType(ListTile),
              )
              .first;
          expect(tester.getSize(tile).height, greaterThanOrEqualTo(48));
          await tester.enterText(target, '80');
          await centeredTap(
            tester,
            find.byKey(const Key('submit-smart-search')),
          );
          expect(origin.smart(http), isEmpty);
          expect(
            find.text(
              english
                  ? 'Enter current battery from 0% to 100%. Target needs current battery, must be higher than it and at most 80%. If current battery is 80% or more, leave the target blank.'
                  : 'Nhập pin hiện tại từ 0% đến 100%. Mức muốn sạc tới cần pin hiện tại, phải cao hơn pin hiện tại và không quá 80%. Nếu pin hiện tại từ 80%, để trống mức muốn sạc tới.',
            ),
            findsOneWidget,
          );
          expect(
            find.text(
              english
                  ? 'At most 80%, above current battery. Can be left blank.'
                  : 'Tối đa 80%, cao hơn pin hiện tại. Có thể để trống.',
            ),
            findsOneWidget,
          );
          await Scrollable.ensureVisible(tester.element(target), alignment: .5);
          await tester.pumpAndSettle();
          final label = find.descendant(
            of: target,
            matching: find.text(
              english ? 'Target battery (≤80%)' : 'Muốn sạc tới (≤80%)',
            ),
          );
          final box = tester.renderObject<RenderBox>(label);
          final bounds = MatrixUtils.transformRect(
            box.getTransformTo(null),
            Offset.zero & box.size,
          );
          var clips = 0;
          for (
            RenderObject? ancestor = box.parent;
            ancestor != null;
            ancestor = ancestor.parent
          ) {
            if (ancestor is RenderClipRect) {
              clips++;
              final clip = MatrixUtils.transformRect(
                ancestor.getTransformTo(null),
                Offset.zero & ancestor.size,
              );
              expect(bounds.top, greaterThanOrEqualTo(clip.top));
              expect(bounds.bottom, lessThanOrEqualTo(clip.bottom));
              expect(bounds.left, greaterThanOrEqualTo(clip.left));
              expect(bounds.right, lessThanOrEqualTo(clip.right));
            }
          }
          expect(clips, greaterThan(0));
          expect(tester.takeException(), isNull);
        });
      }
    }
  }
  for (final english in [false, true]) {
    testWidgets(
      'optional target validates SoC and keeps exact arrival reserve compact english=$english',
      (tester) async {
        final http = origin.fixture(
          intercept: (r) async =>
              r.path == 'stations' && r.uri.queryParameters['sort'] == 'smart'
              ? reply(200, {
                  ...page(
                    [
                      {
                        ...station('31', 'Arrival station', smart: true),
                        'reach': 'tight',
                        'arrival_forecast': {'arrival_soc_percent': 9.96},
                        'est_energy_kwh': null,
                        'charge_forecast': {
                          'end_soc_percent':
                              r.uri.queryParameters.containsKey(
                                'target_soc_percent',
                              )
                              ? 80
                              : null,
                        },
                        'est_total_min': 25,
                        'road_estimate': {
                          'distance_m': 1000,
                          'duration_s': 60,
                          'computed_at': '2026-11-30T00:00:00Z',
                        },
                      },
                    ],
                    pageSize: 3,
                    rangeKm: 20,
                    rankingSource: 'vietmap_route',
                  ),
                  'selection_mode': 'smart',
                })
              : null,
        );
        final c = await origin.login(
          tester,
          http,
          origin.TestLocation(() async => originLocation),
        );
        await tester.binding.setSurfaceSize(const Size(320, 844));
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        if (english) {
          c
              .read(profileControllerProvider.notifier)
              .selectLanguage(AppLanguage.english);
        }
        await tester.pumpAndSettle();
        await origin.tap(tester, 'open-discovery-origin');
        await origin.tap(tester, 'discovery-use-location');
        await origin.tap(tester, 'open-suggestions');
        expect(find.byKey(const Key('suggestion-target')), findsNothing);
        await origin.tap(tester, 'charging-need-details');
        await tester.enterText(
          find.byKey(const Key('suggestion-target')),
          '80',
        );
        await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
        expect(origin.smart(http), isEmpty);
        await tester.ensureVisible(find.byKey(const Key('suggestion-soc')));
        await tester.enterText(find.byKey(const Key('suggestion-soc')), '50');
        await tester.pump();
        for (final invalid in ['50', '49', '80.1', '90', '100.1']) {
          await tester.ensureVisible(
            find.byKey(const Key('suggestion-target')),
          );
          // Bypass edit filtering to exercise the independent submit guard.
          final targetInput = tester.widget<TextField>(
            find.byKey(const Key('suggestion-target')),
          );
          targetInput.controller!.text = invalid;
          targetInput.onChanged!(invalid);
          await tester.pump();
          await centeredTap(
            tester,
            find.byKey(const Key('submit-smart-search')),
          );
          expect(origin.smart(http), isEmpty);
        }
        await tester.ensureVisible(find.byKey(const Key('suggestion-target')));
        await tester.enterText(
          find.byKey(const Key('suggestion-target')),
          '80',
        );
        await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
        expect(
          origin.smart(http).last.uri.queryParameters,
          containsPair('target_soc_percent', '80.0'),
        );
        expect(
          origin.smart(http).last.uri.queryParameters,
          containsPair('soc_percent', '50.0'),
        );
        await tester.scrollUntilVisible(
          find.textContaining(english ? 'Approx. 9.9%' : 'Khoảng 9,9%'),
          180,
          scrollable: find.byType(Scrollable).first,
        );
        expect(
          find.textContaining(english ? 'Approx. 9.9%' : 'Khoảng 9,9%'),
          findsOneWidget,
        );
        expect(find.textContaining('10.0%'), findsNothing);
        expect(
          find.text(english ? 'Target battery: 80%' : 'Muốn sạc tới: 80%'),
          findsOneWidget,
        );
        expect(
          find.text(english ? 'Estimate details' : 'Chi tiết ước tính'),
          findsOneWidget,
        );
        expect(
          find.text(english ? 'Estimated charging' : 'Sạc ước tính'),
          findsNothing,
        );
        await centeredTap(
          tester,
          find.text(english ? 'Estimate details' : 'Chi tiết ước tính'),
        );
        final shortCopy = find.text(
          english
              ? 'Estimated for your vehicle model; actual results may vary.'
              : 'Ước tính theo mẫu xe; thực tế có thể khác.',
        );
        expect(shortCopy, findsOneWidget);
        expect(
          find.textContaining(
            english
                ? 'Estimated from catalog capacity'
                : 'Ước tính từ dung lượng',
          ),
          findsNothing,
        );
        expect(
          find.textContaining(
            english
                ? 'Battery voltage compatibility is unknown.'
                : 'Chưa xác định tương thích điện áp pin.',
          ),
          findsNothing,
        );
        final details = find
            .ancestor(of: shortCopy, matching: find.byType(ExpansionTile))
            .first;
        expect(
          tester.widget<ExpansionTile>(details).expandedCrossAxisAlignment,
          CrossAxisAlignment.stretch,
        );
        expect(
          find.descendant(
            of: details,
            matching: find.textContaining(
              english ? 'Charger TRU-12 · Connector 1' : 'Trụ TRU-12 · Cổng 1',
            ),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: details,
            matching: find.textContaining(
              english ? 'Wait on arrival' : 'Chờ lúc đến',
            ),
          ),
          findsOneWidget,
        );
        expect(
          find.text(english ? 'Estimated charging' : 'Sạc ước tính'),
          findsOneWidget,
        );
        expect(
          find.text(
            english ? 'Estimated upper cost' : 'Chi phí tối đa ước tính',
          ),
          findsOneWidget,
        );
        await centeredTap(
          tester,
          find.text(english ? 'Estimate details' : 'Chi tiết ước tính'),
        );
        await tester.scrollUntilVisible(
          find.byKey(const Key('charging-need-details')),
          -180,
          scrollable: find.byType(Scrollable).first,
        );
        if (find.byKey(const Key('suggestion-target')).evaluate().isEmpty) {
          await origin.tap(tester, 'charging-need-details');
        }
        await tester.enterText(find.byKey(const Key('suggestion-target')), '');
        await tester.pump();
        expect(
          find.byKey(const ValueKey('suggestion-result-31')),
          findsNothing,
        );
        await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
        expect(
          origin.smart(http).last.uri.queryParameters,
          isNot(contains('target_soc_percent')),
        );
        await tester.scrollUntilVisible(
          find.text(english ? 'Estimate details' : 'Chi tiết ước tính'),
          180,
          scrollable: find.byType(Scrollable).first,
        );
        await centeredTap(
          tester,
          find.text(english ? 'Estimate details' : 'Chi tiết ước tính'),
        );
        await tester.pumpAndSettle();
        expect(
          find.text(english ? 'Estimated charging' : 'Sạc ước tính'),
          findsNothing,
        );
        expect(tester.takeException(), isNull);
      },
    );
  }
  test(
    'blank battery sends consent but no SoC and decodes road selection provenance',
    () async {
      final http = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(vehicles: [leafVehicle()])),
          'stations' => reply(200, nearestPage()),
          _ => throw StateError('Unexpected route'),
        },
      );
      final session = sessionWith(http);
      await session.signIn('test@example.invalid', 'password');
      final repo = ApiStationRepository(session, '9');
      final result = await repo.search(
        '9',
        initialStationSearch,
        smart: (soc: null, targetSoc: null),
        origin: const DiscoveryOrigin.device(originLocation),
        shareOriginWithPowerMe: true,
        consentToRoute: true,
      );
      expect(result.selectionMode, StationSelectionMode.roadNearest);
      expect(result.items.single.roadEstimate!.distanceM, 4200);
      final query = http.requests.last.uri.queryParameters;
      expect(query['location_consent'], 'true');
      expect(query.containsKey('soc_percent'), false);
      repo.dispose();
    },
  );
  for (final httpFailure in [true, false]) {
    testWidgets(
      'failed update keeps stations and disables duplicate update http=$httpFailure',
      (tester) async {
        final pending = Completer<void>();
        var calls = 0;
        var fail = true;
        final http = origin.fixture(
          intercept: (r) async {
            if (r.path != 'stations' ||
                r.uri.queryParameters['sort'] != 'smart') {
              return null;
            }
            calls++;
            if (calls > 1 && fail) {
              await pending.future;
              return httpFailure
                  ? reply(503, {'error': 'provider_unavailable'})
                  : reply(200, nearestPage(failed: true));
            }
            return reply(200, {
              ...nearestPage(),
              'route_coverage': {
                'candidates': 2,
                'succeeded': 1,
                'unavailable': 1,
                'partial': true,
              },
            });
          },
        );
        await origin.login(
          tester,
          http,
          origin.TestLocation(() async => originLocation),
        );
        await origin.tap(tester, 'open-discovery-origin');
        await origin.tap(tester, 'discovery-use-location');
        await origin.tap(tester, 'open-suggestions');
        await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
        final button = find.byKey(const Key('update-suggestions'));
        await tester.ensureVisible(button);
        await tester.tap(button);
        await tester.pump();
        expect(tester.widget<TextButton>(button).onPressed, isNull);
        expect(
          find.byKey(const Key('suggestion-result-count')),
          findsOneWidget,
        );
        await tester.tap(button);
        await tester.pump();
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 50)),
        );
        await tester.pump();
        await tester.pump(const Duration(seconds: 1));
        expect(calls, 2);
        pending.complete();
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('suggestion-update-error')),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('suggestion-result-count')),
          findsOneWidget,
        );
        fail = false;
        await centeredTap(tester, button);
        expect(calls, 3);
        expect(find.byKey(const Key('suggestion-update-error')), findsNothing);
        await tester.ensureVisible(find.byKey(const Key('suggestion-soc')));
        await tester.enterText(find.byKey(const Key('suggestion-soc')), '30');
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('suggestion-result-count')), findsNothing);
      },
    );
  }
  for (final code in ['invalid_input', 'invalid_search']) {
    test('route retry compatibility $code', () async {
      final http = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(vehicles: [leafVehicle()])),
          'stations' =>
            r.uri.queryParameters.containsKey('retry_routes')
                ? reply(400, {'error': code})
                : reply(200, nearestPage()),
          _ => throw StateError('Unexpected route'),
        },
      );
      final session = sessionWith(http);
      await session.signIn('test@example.invalid', 'password');
      final repo = ApiStationRepository(session, '9');
      final future = repo.search(
        '9',
        initialStationSearch,
        smart: (soc: null, targetSoc: null),
        origin: const DiscoveryOrigin.device(originLocation),
        shareOriginWithPowerMe: true,
        consentToRoute: true,
        retryRoutes: true,
      );
      if (code == 'invalid_input') {
        expect((await future).items, hasLength(1));
        final requests = http.requests
            .where((r) => r.path == 'stations')
            .toList();
        expect(requests, hasLength(2));
        expect(requests.first.uri.queryParameters['retry_routes'], 'true');
        final original = Map.of(requests.first.uri.queryParameters)
          ..remove('retry_routes');
        expect(requests.last.uri.queryParameters, original);
      } else {
        await expectLater(future, throwsA(anything));
        expect(http.requests.where((r) => r.path == 'stations'), hasLength(1));
      }
      repo.dispose();
    });
  }
  for (final legacy in [false, true]) {
    testWidgets(
      'blank battery uses explicit submit and truthful selection labels legacy=$legacy',
      (tester) async {
        final http = origin.fixture(
          intercept: (r) async =>
              r.path == 'stations' && r.uri.queryParameters['sort'] == 'smart'
              ? reply(200, nearestPage(legacy: legacy))
              : null,
        );
        final gps = origin.TestLocation(() async => originLocation);
        final container = await origin.login(tester, http, gps);
        await origin.tap(tester, 'open-discovery-origin');
        await origin.tap(tester, 'discovery-use-location');
        await origin.tap(tester, 'open-suggestions');
        expect(origin.smart(http), isEmpty);
        expect(
          find.textContaining('PowerMe gửi điểm đi tới Vietmap'),
          findsOneWidget,
        );
        await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
        expect(
          origin.smart(http).single.uri.queryParameters,
          containsPair('location_consent', 'true'),
        );
        final label = legacy
            ? find.byKey(const Key('suggestion-result-count'))
            : find.text('Gần theo đường đi');
        await tester.scrollUntilVisible(
          label,
          180,
          scrollable: find.byType(Scrollable).first,
        );
        expect(label, findsOneWidget);
        if (legacy) {
          expect(
            find.textContaining('Chưa xác nhận thứ tự theo đường bộ'),
            findsOneWidget,
          );
          expect(find.textContaining('4,2 km đường bộ'), findsNothing);
        } else {
          expect(
            find.textContaining('So sánh đường đi của tối đa 6'),
            findsNothing,
          );
          await origin.tap(tester, 'road-selection-details');
          await tester.scrollUntilVisible(
            find.textContaining('So sánh đường đi của tối đa 6'),
            120,
            scrollable: find.byType(Scrollable).first,
          );
          expect(
            find.textContaining('So sánh đường đi của tối đa 6'),
            findsOneWidget,
          );
          await tester.scrollUntilVisible(
            find.textContaining('4,2 km đường bộ'),
            120,
            scrollable: find.byType(Scrollable).first,
          );
          expect(find.textContaining('4,2 km đường bộ'), findsOneWidget);
        }
        expect(
          http.requests.where((r) => r.method == 'POST').map((r) => r.path),
          ['auth/login'],
        );
        container.read(routerProvider).go('/profile');
        await tester.pumpAndSettle();
      },
    );
  }
  testWidgets(
    'provider failure has a retry state instead of an empty compatible list',
    (tester) async {
      final http = origin.fixture(
        intercept: (r) async =>
            r.path == 'stations' && r.uri.queryParameters['sort'] == 'smart'
            ? reply(200, nearestPage(failed: true))
            : null,
      );
      await origin.login(
        tester,
        http,
        origin.TestLocation(() async => originLocation),
      );
      await origin.tap(tester, 'open-discovery-origin');
      await origin.tap(tester, 'discovery-use-location');
      await origin.tap(tester, 'open-suggestions');
      await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
      final unavailable = find.textContaining(
        'Chưa lấy được đường đi đến các trạm. Hãy thử lại.',
      );
      await tester.scrollUntilVisible(
        unavailable,
        180,
        scrollable: find.byType(Scrollable).first,
      );
      expect(unavailable, findsOneWidget);
      expect(find.text('Không tìm thấy trạm tương thích.'), findsNothing);
      expect(
        origin.smart(http).last.uri.queryParameters['retry_routes'],
        isNull,
      );
      final beforeRetry = origin.smart(http).length;
      await centeredTap(tester, find.widgetWithText(OutlinedButton, 'Thử lại'));
      expect(origin.smart(http), hasLength(beforeRetry + 1));
      expect(
        origin.smart(http).last.uri.queryParameters['retry_routes'],
        'true',
      );
      await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
      expect(
        origin.smart(http).last.uri.queryParameters['retry_routes'],
        isNull,
      );
      expect(unavailable, findsOneWidget);
      expect(find.text('Không tìm thấy trạm tương thích.'), findsNothing);
    },
  );
  testWidgets(
    'nearby heading and collapsed policy wrap in English at 320px/200%',
    (tester) async {
      final http = origin.fixture(
        intercept: (r) async =>
            r.path == 'stations' && r.uri.queryParameters['sort'] == 'smart'
            ? reply(200, nearestPage())
            : null,
      );
      final c = await origin.login(
        tester,
        http,
        origin.TestLocation(() async => originLocation),
      );
      await tester.binding.setSurfaceSize(const Size(320, 844));
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      c
          .read(profileControllerProvider.notifier)
          .selectLanguage(AppLanguage.english);
      await tester.pumpAndSettle();
      await origin.tap(tester, 'open-discovery-origin');
      await origin.tap(tester, 'discovery-use-location');
      await origin.tap(tester, 'open-suggestions');
      await centeredTap(tester, find.byKey(const Key('submit-smart-search')));
      final heading = find.text('Nearby by road').first;
      await tester.scrollUntilVisible(
        heading,
        160,
        scrollable: find.byType(Scrollable).first,
      );
      expect(heading, findsOneWidget);
      expect(find.textContaining('Compares routes for up to 6'), findsNothing);
      await origin.tap(tester, 'road-selection-details');
      expect(
        find.textContaining('Compares routes for up to 6'),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    },
  );
}
