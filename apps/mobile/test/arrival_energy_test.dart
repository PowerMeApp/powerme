import 'package:driver_app/features/stations/presentation/station_copy.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';

void main() {
  test(
    'arrival display never crosses reach thresholds or presents positive reserve as zero',
    () {
      const vi = AppCopy(AppLanguage.vietnamese),
          en = AppCopy(AppLanguage.english);
      expect(arrivalBatteryLabel(.01, vi), 'Khoảng <0,1%');
      expect(arrivalBatteryLabel(.01, en), 'Approx. <0.1%');
      expect(arrivalBatteryLabel(9.96, en), 'Approx. 9.9%');
      expect(arrivalBatteryLabel(null, en), 'Unknown');
    },
  );
  test(
    'SoC covers the full range and optional target requires SoC and must exceed it',
    () {
      for (final soc in [0.0, 80.0, 90.0, 100.0]) {
        expect(validSmartSearch((soc: soc, targetSoc: null)), isTrue);
      }
      expect(validSmartSearch((soc: null, targetSoc: 6.0)), isFalse);
      expect(validSmartSearch((soc: 50.0, targetSoc: 80.0)), isTrue);
      expect(validSmartSearch((soc: 50.0, targetSoc: 50.0)), isFalse);
      for (final target in [49.0, 50.0, 100.1, double.nan, double.infinity]) {
        expect(validSmartSearch((soc: 50.0, targetSoc: target)), isFalse);
      }
      expect(validSmartSearch((soc: 99.0, targetSoc: 100.0)), isTrue);
      expect(validSmartSearch((soc: double.nan, targetSoc: null)), isFalse);
    },
  );
}
