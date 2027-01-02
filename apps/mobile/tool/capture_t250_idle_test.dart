import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../test/driver_api_fixture.dart';
import '../test/t146_session_widget_test.dart' as journey;
import '../test/t250_idle_widget_test.dart' as live;
import 'capture_phase2_test.dart' show capture;
import 'capture_t146_sessions_test.dart' show loadFonts;

void main() {
  const output = String.fromEnvironment('T250_CAPTURE_DIR');
  for (final narrow in [false, true]) {
    for (final state in [
      'waiting',
      'grace',
      'accruing',
      'closed',
      'final',
      'no-fee',
      'stale',
    ]) {
      testWidgets('T250 Vietnamese $state narrow=$narrow', (tester) async {
        expect(output, isNotEmpty);
        await tester.runAsync(loadFonts);
        await journey.viewport(tester, narrow);
        var fail = false;
        final snapshot = live.liveSnapshot(
          state == 'stale' ? 'grace' : state,
          noFee: state == 'no-fee',
        );
        final api = journey.fixtureWith(
          (r) async => switch (r.path) {
            'sessions/78/progress' =>
              fail
                  ? reply(503, {'error': 'unavailable'})
                  : reply(200, snapshot),
            'sessions/78/statement' => reply(
              200,
              live.liveStatement(noFee: state == 'no-fee'),
            ),
            _ => throw StateError('Unexpected ${r.path}'),
          },
        );
        final boundary = GlobalKey();
        await live.openLive(tester, api, boundaryKey: boundary);
        if (state == 'stale') {
          fail = true;
          await journey.tick(tester);
        }
        await tester.runAsync(() async {
          for (final name in [
            'powerme-master-icon.png',
            'powerme-wordmark.png',
            'powerme-master-lockup.png',
          ]) {
            await precacheImage(
              AssetImage('assets/brand/$name'),
              boundary.currentContext!,
            );
          }
        });
        await capture(
          tester,
          boundary,
          '$output/${narrow ? '320-2x' : '390-1x'}-vi-$state.png',
        );
        if (state == 'accruing') {
          await journey.tap(tester, find.text('Chi tiết phí và bậc'));
          await journey.reveal(tester, find.text('Bậc phí tiếp theo (ICT)'));
          await capture(
            tester,
            boundary,
            '$output/${narrow ? '320-2x' : '390-1x'}-vi-rate-details.png',
          );
        }
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox());
        await tester.pump();
      });
    }
  }
}
