import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pinTag, ReservationBook } from './reservation-book.mjs';
test('offline check-in survives restart and remains arrived after expiry', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'powerme-reservation-')), 'book');
  const book = new ReservationBook(file);
  assert.ok(book.reserve(1, 12, pinTag(12, '014278'), 1000, 1));
  assert.equal(book.checkIn(2, '014278', 900), false);
  assert.ok(book.checkIn(1, '014278', 999));
  const replay = new ReservationBook(file);
  assert.equal(replay.checkIn(1, '014278', 1001), false);
  assert.equal(replay.rows[0].outcome, 'arrived');
  assert.equal(replay.rows[0].at, 999);
});
