import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/charging/presentation/charge_flow_visuals.dart';
import 'package:driver_app/features/charging/presentation/charge_session_readout.dart';
import 'package:flutter/material.dart' hide ConnectionState;
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/core/widgets/charging_estimate_readout.dart';

void main() {
  testWidgets(
    'large energy readout precedes circle; transition phases keep order',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(320, 844));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      for (final phase in ChargeRingPhase.values) {
        await tester.pumpWidget(
          MaterialApp(
            home: MediaQuery(
              data: const MediaQueryData(textScaler: TextScaler.linear(2)),
              child: Scaffold(
                body: SingleChildScrollView(
                  child: SizedBox(
                    width: 280,
                    child: ChargeRing(
                      icon: Icons.bolt,
                      label: 'Energy delivered',
                      energy: '10.23 kWh',
                      fraction: .5,
                      phase: phase,
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        final value = find.text('10.23 kWh');
        final circleIcon = find.byIcon(Icons.bolt);
        expect(value, findsOneWidget);
        if (phase == ChargeRingPhase.energy) {
          expect(
            tester.getRect(value).bottom,
            lessThan(tester.getRect(circleIcon).top),
          );
        } else {
          expect(
            tester.getRect(value).top,
            greaterThan(tester.getRect(circleIcon).bottom),
          );
        }
        expect(tester.widget<ChargeRing>(find.byType(ChargeRing)).fraction, .5);
        expect(tester.takeException(), isNull);
      }
    },
  );
  testWidgets(
    'forecast visibility requires server end; pending stop keeps usability guard',
    (tester) async {
      for (final (status, meter, waiting) in [
        (SessionState.active, null, false),
        (SessionState.active, null, true),
        (SessionState.stopping, null, true),
        (SessionState.closed, null, false),
        (SessionState.closed, 1400, false),
        (SessionState.review, 1400, false),
      ]) {
        final progress = ChargeProgress(
          status: status,
          settlement: SettlementState.pending,
          connection: ConnectionState.online,
          quality: DataQuality.observed,
          updatedAt: DateTime.utc(2026, 12, 1),
          limitValue: 10000,
          consumedWh: 1200,
          meterStopWh: meter,
          energyWh: meter == null ? null : 1200,
          estimatedCostVnd: null,
          billingReviewRequired: false,
        );
        for (final card in [false, true]) {
          await tester.pumpWidget(
            MaterialApp(
              home: Scaffold(
                body: SingleChildScrollView(
                  child: card
                      ? ChargeProgressCard(
                          progress: progress,
                          copy: const AppCopy(AppLanguage.vietnamese),
                        )
                      : ChargeSessionReadout(
                          progress: progress,
                          copy: const AppCopy(AppLanguage.vietnamese),
                          waitingForStop: waiting,
                          hasStopRequest: true,
                        ),
                ),
              ),
            ),
          );
          if (status == SessionState.stopping) {
            expect(find.text('Chờ trụ xác nhận dừng'), findsOneWidget);
          }
          final forecast = find.byType(TimeLeftReadout);
          expect(
            forecast,
            progress.confirmsEnd ? findsNothing : findsOneWidget,
          );
          if (!progress.confirmsEnd) {
            expect(
              tester.widget<TimeLeftReadout>(forecast).usable,
              status == SessionState.active && (!waiting || card),
            );
          }
          expect(tester.takeException(), isNull);
        }
      }
    },
  );
  for (final origin in [
    SessionOrigin.appQr,
    SessionOrigin.rfid,
    SessionOrigin.hmiPassword,
    SessionOrigin.freeVend,
  ]) {
    for (final language in AppLanguage.values) {
      testWidgets(
        'cost mode readout and summaries preserve estimate capability: $origin $language',
        (tester) async {
          final copy = AppCopy(language);
          final snapshot = ChargeProgress(
            origin: origin,
            paymentMode: PaymentMode.csmsBilled,
            serverCanStop: origin == SessionOrigin.appQr,
            status: SessionState.active,
            settlement: SettlementState.pending,
            connection: ConnectionState.online,
            quality: DataQuality.observed,
            updatedAt: DateTime.utc(2026, 11, 24),
            billingMode: ChargingMode.cost,
            limitValue: 100000,
            costEstimateVnd: 45000,
            costQuality: ChargeCostQuality.exact,
            consumedWh: 1200,
            meterStopWh: null,
            energyWh: null,
            estimatedCostVnd: 60000,
            billingReviewRequired: false,
          );
          await tester.pumpWidget(
            MaterialApp(
              home: Scaffold(
                body: SingleChildScrollView(
                  child: Column(
                    children: [
                      ChargeSessionReadout(
                        copy: copy,
                        progress: snapshot,
                        waitingForStop: false,
                        hasStopRequest: false,
                      ),
                      ChargeSessionMetrics(
                        copy: copy,
                        progress: snapshot,
                        includeEnergy: true,
                      ),
                      ChargeSessionMetrics(
                        copy: copy,
                        progress: snapshot,
                        includeEnergy: true,
                        summary: true,
                      ),
                      ChargeProgressCard(progress: snapshot, copy: copy),
                    ],
                  ),
                ),
              ),
            ),
          );
          final ring = tester.widget<ChargeRing>(find.byType(ChargeRing));
          if (origin == SessionOrigin.appQr) {
            expect(ring.fraction, 0.45);
            expect(
              ring.energy,
              contains(
                language == AppLanguage.vietnamese ? '45.000' : '45,000',
              ),
            );
            expect(
              find.textContaining(
                language == AppLanguage.vietnamese ? '60.000' : '60,000',
              ),
              findsWidgets,
            );
          } else {
            expect(ring.fraction, isNull);
            expect(
              ring.energy,
              copy.text('Chưa có tạm tính', 'Estimate unavailable'),
            );
            expect(
              find.textContaining(RegExp(r'45[.,]000|60[.,]000')),
              findsNothing,
            );
            expect(
              find.text(copy.text('Chưa có tạm tính', 'Estimate unavailable')),
              findsWidgets,
            );
            expect(snapshot.canStop, isFalse);
          }
          expect(find.text('Không tính qua app'), findsNothing);
          expect(find.text('Not billed in app'), findsNothing);
          expect(tester.takeException(), isNull);
        },
      );
    }
  }
}
