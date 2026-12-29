import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { anchorTime, buildHistory, day, tariffAt } from './history-90d-model.mjs';
import { records } from './history-90d-records.mjs';
import { seedHistory90d, validateTarget } from './seed-history-90d.mjs';

const anchor = '2026-12-29';

test('T248 chỉ nhận DB riêng qua loopback và ngày neo hợp lệ', () => {
  const valid = 'postgresql://127.0.0.1:54448/powerme_t248_test';
  assert.equal(validateTarget(valid), 'powerme_t248_test');
  for (const url of [
    undefined,
    valid + '?host=elsewhere',
    valid.replace('127.0.0.1', '10.0.0.1'),
    valid.replace('powerme_t248_test', 'powerme_staging'),
    valid + '#invalid',
  ])
    assert.throws(() => validateTarget(url));
  assert.throws(() => anchorTime('2026-11-31'));
});

test('T248 biểu giá ICT đổi tại khung 17:30 và 22:30, Chủ nhật không có cao điểm', () => {
  const date = anchorTime(anchor);
  const local = (text) => Date.parse(text + '+07:00') / 1000;
  assert.equal(tariffAt(date, local('2026-12-26T17:29:59')).band, 'normal');
  assert.equal(tariffAt(date, local('2026-12-26T17:30:00')).band, 'peak');
  assert.equal(tariffAt(date, local('2026-12-26T22:30:00')).band, 'normal');
  assert.equal(tariffAt(date, local('2026-12-27T17:30:00')).band, 'normal');
  assert.equal(tariffAt(date, date - 30 * day - 1).version, 1);
  assert.equal(tariffAt(date, date - 30 * day).rate, 2400);
});

test('T248 sinh tất định, đo theo đường sạc và các ca kiểm thử có đúng phân bố', () => {
  const key = (record) =>
    createHash('sha256')
      .update(JSON.stringify([record.data, record.samples, record.finance]))
      .digest('hex');
  const fixture = records(buildHistory(anchor, 247));
  assert.equal(key(fixture), key(records(buildHistory(anchor, 247))));
  assert.equal(fixture.inventory.length, 28);
  assert.equal(fixture.inventory.flatMap((s) => s.points).length, 34);
  assert.equal(fixture.drivers.length, 740);
  assert.equal(fixture.drivers.filter((d) => d.second).length, 50);
  assert.equal(fixture.drivers.filter((d) => d.rfid).length, 140);
  assert.equal(fixture.data.filter((s) => s.dense).length, 30);
  assert.equal(fixture.review.size, 10);
  assert.equal(fixture.bookings.length, 700);
  for (const [status, count] of Object.entries({
    fulfilled: 525,
    cancelled_free: 70,
    cancelled_late: 35,
    expired_no_show: 50,
    voided: 20,
  })) {
    assert.equal(fixture.bookings.filter((r) => r.state === status).length, count);
  }
  assert.equal(fixture.finance.ledger.filter((t) => t.balance < 0).length, 5);
  assert.ok(fixture.sessions.every((s) => s.stopped < fixture.end && s.start >= fixture.start));
  assert.ok(fixture.sessions.some((s) => s.segments.length > 1));
  assert.equal(
    fixture.sessions
      .filter((s) => !s.failed && s.gun.type === 'type2')
      .every((s) => s.samples.length >= 2),
    true,
  );
});

test(
  'T248 nạp đủ DB, kiểm các ràng buộc, chạy lại không nhân bản',
  { skip: !process.env.T248_DATABASE_URL },
  async () => {
    const options = { url: process.env.T248_DATABASE_URL, anchor, seed: 247, prepare: true };
    const first = await seedHistory90d(options);
    const second = await seedHistory90d(options);
    assert.equal(second.reused, true);
    assert.equal(first.digest, second.digest);
    assert.deepEqual(first.violations, {});
    assert.equal(Number(first.wallets_in_shortfall), 5);
    assert.equal(Number(first.bookings), 700);
    const expected = {
      'HCM-APP-Q1-01': 'invest',
      'HCM-APP-BT-01': 'invest',
      'HN-CG-01': 'invest',
      'HN-TX-01': 'invest',
      'HCM-APP-TB-01': 'upgrade',
      'HN-LB-01': 'restrict',
      'HP-HA-01': 'restrict',
      'HCM-APP-TD-03': 'close',
      'DN-ST-01': 'new',
      'CT-CR-01': 'new',
    };
    for (const ranking of first.rankings)
      assert.equal(ranking.ranking, expected[ranking.site_code] ?? 'keep', ranking.site_code);
    await assert.rejects(() => seedHistory90d({ ...options, seed: 248 }), /đã có bộ T248 khác/);
  },
);
