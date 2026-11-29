import 'dart:io';
import 'package:driver_app/app/composition/api_app.dart';
import 'package:driver_app/app/composition/vietmap_config.dart';
import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/charging/presentation/charge_mode_widgets.dart';
import 'package:driver_app/features/charging/presentation/charge_session_readout.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/features/stations/presentation/api_discovery_components.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import '../test/driver_api_fixture.dart';
import '../test/driver_api_widget_test.dart' show enterAccount;
import '../test/driver_discovery_fixture.dart' as discovery;
import '../test/phase1_refund_rfid_test.dart' as phase;
import '../test/phase2_profile_api_test.dart' show personal;
import '../test/t146_session_fixture.dart';
import '../test/support/phase3_fixture.dart';
import '../test/support/charge_modes_fixture.dart';
import 'capture_phase2_test.dart' show capture;

void main() {
  const output = String.fromEnvironment('POWERME_POLISH_CAPTURE');
  const fonts = String.fromEnvironment('POWERME_PREVIEW_FONTS');
  for (final language in AppLanguage.values) {
    for (final (width, scale) in [(390.0, 1.0), (320.0, 2.0)]) {
      testWidgets('bounded polish ${language.name} $width/$scale', (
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
        final messenger =
            TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
        final mapChannels = <MethodChannel>[];
        messenger.setMockMethodCallHandler(SystemChannels.platform_views, (
          call,
        ) async {
          if (call.method == 'create') {
            final id = (call.arguments as Map)['id'] as int;
            final channel = MethodChannel('plugins.flutter.io/maplibre_gl_$id');
            mapChannels.add(channel);
            messenger.setMockMethodCallHandler(channel, (_) async => null);
            return id;
          }
          if (call.method == 'resize') return {'width': 390.0, 'height': 200.0};
          return null;
        });
        addTearDown(() {
          messenger.setMockMethodCallHandler(
            SystemChannels.platform_views,
            null,
          );
          for (final channel in mapChannels) {
            messenger.setMockMethodCallHandler(channel, null);
          }
        });
        phase.layout(tester, width, scale);
        tester.view.padding = const FakeViewPadding(top: 24, bottom: 24);
        addTearDown(tester.view.resetPadding);
        final api = DriverApiFixture(
          (r) async => switch (r.path) {
            'auth/login' => reply(200, tokens(accessA)),
            'me' => reply(
              200,
              account(id: '7', vehicles: [discovery.leafVehicle()]),
            ),
            'me/profile' => reply(200, personal()),
            'stations' => reply(
              200,
              discovery.page([discovery.station('31', 'Trạm PowerMe')]),
            ),
            'connectors/by-code/TRU-11/1' => reply(200, {
              'connector_id': discovery.firstConnector,
              'display_code': 'TRU-11',
              'connector_no': 1,
              'site_name': 'Trạm PowerMe',
              'status': 'Available',
              'is_online': true,
              'tariff': tariffFixture(),
            }),
            'loyalty' => reply(200, loyaltySummary()),
            'loyalty/transactions' => reply(
              200,
              discovery.page([pointEntry('earn', 600, id: 5)]),
            ),
            'sessions' => reply(
              200,
              ownedPageJson(
                r.queryParameters['view'] == 'active'
                    ? []
                    : [ownedSessionJson(origin: 'app_qr')],
              ),
            ),
            'sessions/78/progress' => reply(200, {
              ...chargeModeProgress(ChargingMode.energy, 10000),
              'origin': 'app_qr',
              'payment_mode': 'csms_billed',
              'can_stop': true,
              'statement_available': false,
            }),
            _ => throw StateError('Unexpected capture request'),
          },
        );
        final key = GlobalKey();
        await tester.pumpWidget(
          RepaintBoundary(
            key: key,
            child: ApiApp(
              config: ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
              httpAdapter: api,
              vietmapConfig: const VietmapConfig('fixture-only'),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await enterAccount(tester);
        final container = phase.container(tester);
        container
            .read(profileControllerProvider.notifier)
            .selectLanguage(language);
        await tester.pumpAndSettle();
        await tester.runAsync(() async {
          for (final name in [
            'powerme-master-icon.png',
            'powerme-wordmark.png',
            'powerme-master-lockup.png',
            'powerme-secondary-icon.png',
          ]) {
            await precacheImage(
              AssetImage('assets/brand/$name'),
              key.currentContext!,
            );
          }
        });
        final prefix = '$output/${width.toInt()}-${language.name}';
        await capture(tester, key, '$prefix-discover.png');
        if (width == 390) {
          final map = find.byType(DiscoveryMap);
          final heading = find.text(
            language == AppLanguage.english
                ? '1 matching stations'
                : '1 trạm phù hợp',
          );
          expect(heading, findsOneWidget);
          final bottom = tester
              .getTopLeft(find.byKey(const Key('nav-discovery')))
              .dy;
          // Desktop cannot paint platform tiles; reserve the full native map footprint.
          final projectedTop =
              tester.getTopLeft(heading).dy + 200 - tester.getSize(map).height;
          expect(
            projectedTop,
            lessThan(bottom),
            reason:
                'result heading must start above navigation with the native map footprint',
          );
        }
        container.read(routerProvider).go('/loyalty');
        await tester.pumpAndSettle();
        await capture(tester, key, '$prefix-loyalty.png');
        if (language == AppLanguage.vietnamese && width == 390 ||
            language == AppLanguage.english && width == 320) {
          container.read(routerProvider).go('/discover');
          await tester.pumpAndSettle();
          await phase.tap(tester, 'station-result-31');
          await phase.visible(tester, 'tariff-periods');
          await capture(tester, key, '$prefix-tariff.png');
          final readsBeforeExpansion = api.requests.length;
          await phase.tap(tester, 'tariff-periods');
          await tester.ensureVisible(find.textContaining('00:00–04:00'));
          await tester.pumpAndSettle();
          await capture(tester, key, '$prefix-tariff-expanded.png');
          expect(api.requests.length, readsBeforeExpansion);
          container.read(routerProvider).go('/history');
          await tester.pumpAndSettle();
          await phase.tap(tester, 'open-owned-session-78');
          expect(find.byType(ChargeModeChoices), findsNothing);
          expect(
            find.textContaining(
              language == AppLanguage.english ? 'Target:' : 'Mục tiêu:',
            ),
            findsOneWidget,
          );
          final stop = find.byKey(const Key('request-stop-charging'));
          expect(stop.hitTestable(), findsOneWidget);
          expect(tester.getSize(stop).height, greaterThanOrEqualTo(48));
          final stopRect = tester.getRect(stop);
          final readout = find.byType(ChargeSessionReadout);
          final energy = find.descendant(
            of: readout,
            matching: find.text(
              language == AppLanguage.english ? '10.23 kWh' : '10,23 kWh',
            ),
          );
          expect(energy, findsOneWidget);
          expect(energy.hitTestable(), findsOneWidget);
          expect(tester.getRect(energy).bottom, lessThan(stopRect.top));
          expect(tester.getRect(readout).top, lessThan(stopRect.top));
          await capture(tester, key, '$prefix-active.png');
          await tester.drag(
            find.byType(Scrollable).first,
            const Offset(0, -250),
          );
          await tester.pumpAndSettle();
          expect(tester.getRect(stop), stopRect);
          final target = find.textContaining(
            language == AppLanguage.english ? 'Target:' : 'Mục tiêu:',
          );
          await tester.ensureVisible(target);
          await tester.pumpAndSettle();
          await capture(tester, key, '$prefix-active-target.png');
          expect(tester.getRect(stop), stopRect);
        }
        if (language == AppLanguage.english && width == 320) {
          container.read(routerProvider).go('/profile');
          await tester.pumpAndSettle();
          await phase.tap(tester, 'edit-profile');
          await phase.visible(tester, 'profile-name');
          await tester.enterText(
            find.byKey(const Key('profile-name')),
            'Keep draft',
          );
          tester.view.viewInsets = const FakeViewPadding(bottom: 260);
          await tester.pumpAndSettle();
          await phase.visible(tester, 'profile-save');
          await tester.pumpAndSettle();
          expect(
            find.byKey(const Key('profile-save')).hitTestable(),
            findsOneWidget,
          );
          await capture(tester, key, '$prefix-keyboard.png');
          tester.view.resetViewInsets();
        }
        expect(
          api.requests.where(
            (r) => r.method != 'GET' && r.path != 'auth/login',
          ),
          isEmpty,
        );
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox());
      });
    }
  }
}
