import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/features/reservations/data/api_reservation_repository.dart';
import 'package:driver_app/features/reservations/domain/reservation.dart';

Map<String, dynamic> bookingJson({String status = 'active'}) => {
  'reservation_no': 42,
  'status': status,
  'delivery_state': 'accepted',
  'created_at': '2026-12-04T03:00:00Z',
  'expires_at': '2026-12-04T03:10:00Z',
  'held_vnd': status == 'active' ? 20000 : 0,
  'fee_vnd': '0',
  'display_code': 'Q7-01',
  'connector_no': 1,
};

void main() {
  test(
    'decode keeps fulfilled arrival distinct from a linked charging session',
    () {
      final booking = decodeReservation(bookingJson(status: 'fulfilled'));
      expect(booking.status, ReservationStatus.fulfilled);
      expect(booking.isActive, false);
      expect(booking.pin, isNull);
      expect(booking.sessions.items, isEmpty);
      expect(booking.withPin('001234').pin, isNull);
    },
  );
  test('future status remains unknown and cannot offer active mutation', () {
    final booking = decodeReservation(bookingJson(status: 'future_state'));
    expect(booking.status, ReservationStatus.unknown);
    expect(booking.isActive, false);
  });
  test('GET never decodes an unexpected PIN and bigint fee stays exact', () {
    final booking = decodeReservation({
      ...bookingJson(),
      'pin': '123456',
      'fee_vnd': '123456789',
    });
    expect(booking.pin, isNull);
    expect(booking.feeVnd, 123456789);
  });
  test('preview carries policy without calculating fees', () {
    final preview = decodeReservationPreview({
      'eta_seconds': 121,
      'buffer_minutes': 3,
      'hold_minutes': 6,
      'eligible': true,
      'held_vnd': 20000,
      'late_cancel_fee_vnd': 10000,
      'no_show_fee_vnd': 20000,
      'free_cancel_grace_seconds': 60,
      'late_cancel_window_seconds': 300,
      'policy_version': 'eta-tariff-v1',
    });
    expect(preview.holdMinutes, 6);
    expect(preview.lateCancelFeeVnd, 10000);
    expect(preview.freeCancelGraceSeconds, 60);
  });
  test('malformed money/date and broken pagination are rejected', () {
    for (final bad in [-1, 1.5, 'oops', 9007199254740992]) {
      expect(
        () => decodeReservation({...bookingJson(), 'held_vnd': bad}),
        throwsFormatException,
      );
    }
    expect(
      () => decodeReservation({...bookingJson(), 'expires_at': 'bad'}),
      throwsFormatException,
    );
    expect(
      () => decodeReservation({...bookingJson(), 'sessions': 'bad'}),
      throwsFormatException,
    );
    expect(
      () => decodeReservationPage({
        'items': [bookingJson()],
        'total': 0,
        'page': 1,
        'page_size': 20,
      }),
      throwsFormatException,
    );
  });
  test(
    'typed related collections retain actual FK pages and unknown enums',
    () {
      final booking = decodeReservation({
        ...bookingJson(),
        'vehicle': {'id': '17', 'brand': 'VinFast', 'model_name': 'VF 8'},
        'connector': {'id': '22', 'number': 1, 'type': 'ccs2'},
        'site': {'id': '3', 'name': 'Q7', 'address': null},
        'sessions': [
          {
            'id': '19',
            'status': 'future',
            'origin': 'app',
            'started_at': '2026-12-04T03:05:00Z',
            'ended_at': null,
          },
        ],
        'collection_pages': {
          'sessions': {'total': 12, 'page': 1, 'page_size': 10},
        },
      });
      expect(booking.vehicleId, '17');
      expect(booking.connectorId, '22');
      expect(booking.sessions.hasNext, true);
      expect(booking.sessions.items.single.id, '19');
      expect(booking.sessions.items.single.status, 'future');
    },
  );
}
