import { day, tariffAt } from './history-90d-model.mjs';

export function records(history) {
  const { sessions, start, end, review } = history;
  const billing = [];
  const segments = [];
  const samples = [];
  const fees = [];
  const bookings = [];
  const lastGun = new Map();
  const lastDriver = new Map();
  const bookingCounts = [525, 70, 35, 50, 20];
  const states = ['fulfilled', 'cancelled_free', 'cancelled_late', 'expired_no_show', 'voided'];
  const eligible = [];
  const data = sessions.map((s) => {
    const paid = s.origin !== 'free_vend' && !s.failed && !review.has(s.n);
    const promo =
      paid &&
      s.origin === 'app_qr' &&
      s.site.city === 'HN' &&
      s.start >= end - 60 * day &&
      s.start < end - 46 * day;
    let exact = 0;
    if (paid) {
      for (const p of s.segments) {
        const value = p.wh * p.rate;
        const rounded = Math.floor((exact + value + 500) / 1000) - Math.floor((exact + 500) / 1000);
        segments.push({
          n: s.n,
          period: p.period,
          version: p.version,
          start: p.start,
          stop: p.end,
          wh: p.wh,
          amount: rounded,
          exact: value,
        });
        exact += value;
      }
      const amount = Math.floor((exact + 500) / 1000);
      s.cost = amount - (promo ? Math.floor(amount / 10) : 0);
      billing.push({
        driver: s.driver.n,
        at: s.stopped + (s.offline ? 60 : 0),
        type: 'session_debit',
        amount: -s.cost,
        ref: s.n,
        origin: s.origin,
      });
    }
    for (const [t, wh, kw, v, a, soc, offered] of s.samples) {
      const isDc = s.gun.type !== 'type2';
      samples.push([s.n, t, s.meter + wh, kw, v, a, isDc ? soc : null, offered]);
    }
    const gunKey = s.point.key * 10 + s.gun.no;
    const availableSince = Math.max(
      lastGun.get(gunKey) ?? start,
      lastDriver.get(s.driver.n) ?? start,
      s.site.opens * day + start,
    );
    if (
      paid &&
      s.origin === 'app_qr' &&
      !s.offline &&
      !s.fault &&
      s.start - availableSince >= 40 * 60 &&
      !(
        s.site.code === 'HCM-APP-PN-01' &&
        s.start < start + 72 * day &&
        s.start - 40 * 60 >= start + 70 * day
      )
    ) {
      eligible.push(s);
    }
    lastGun.set(
      gunKey,
      s.stopped + (s.fault ? (s.point.code === 'RHDC80K-YJ-EU' ? 7200 : 3600) : 60),
    );
    lastDriver.set(s.driver.n, s.stopped + 60);
    return {
      n: s.n,
      point: s.point.key,
      gun: s.gun.no,
      driver: s.origin === 'free_vend' ? null : s.driver.n,
      second: s.vehicle === s.driver.second,
      origin: s.origin,
      start: s.start,
      stop: s.stopped,
      meter: s.meter,
      wh: s.energy,
      fault: s.fault,
      offline: s.offline,
      promo,
      cost: s.cost ?? null,
      review: review.has(s.n),
      failed: s.failed,
      dense: s.sampleSec === 30,
      version: tariffAt(end, s.start).version,
    };
  });
  // Rải booking trong toàn kỳ, lấy tối đa một booking trên mỗi khoảng súng và tài xế cùng rảnh.
  const count = bookingCounts.reduce((a, b) => a + b, 0);
  if (eligible.length < count) throw new Error('Không đủ khoảng trống để tạo 700 booking.');
  let previousIndex = -1;
  for (let i = 0; i < count; i++) {
    const index = Math.floor(((i + 0.5) * eligible.length) / count);
    const s = eligible[index];
    if (index <= previousIndex) throw new Error('Booking lặp phiên.');
    previousIndex = index;
    const selector = (i * 37) % count;
    const state = states.find(
      (_, j) => selector < bookingCounts.slice(0, j + 1).reduce((a, b) => a + b, 0),
    );
    const created = s.start - (state === 'fulfilled' ? 10 : 30) * 60;
    const expires = created + 12 * 60;
    const ended =
      state === 'fulfilled'
        ? s.start
        : state === 'expired_no_show'
          ? expires
          : created + (state === 'cancelled_late' ? 10 : 4) * 60;
    const band = tariffAt(end, created).band;
    const booking = {
      n: i + 1,
      session: state === 'fulfilled' ? s.n : null,
      driver: s.driver.n,
      second: s.vehicle === s.driver.second,
      point: s.point.key,
      gun: s.gun.no,
      state,
      created,
      expires,
      ended,
      band,
    };
    bookings.push(booking);
    const amount = state === 'cancelled_late' ? 10000 : state === 'expired_no_show' ? 20000 : 0;
    fees.push({ driver: s.driver.n, at: created - 30, type: 'booking_hold', amount: 20000 });
    if (amount)
      fees.push({
        driver: s.driver.n,
        at: ended,
        type: 'reservation_fee',
        amount: -amount,
        ref: booking.n,
      });
  }
  return {
    ...history,
    data,
    segments,
    samples,
    bookings,
    finance: buildLedger(history, [...billing, ...fees]),
  };
}

function buildLedger(history, events) {
  const topups = [];
  const ledger = [];
  const loyalty = [];
  const refunds = [];
  const adjustments = [];
  const balance = Array(history.drivers.length + 2).fill(0);
  const points = Array(balance.length).fill(0);
  const entries = Array(balance.length).fill(0);
  const pointEntries = Array(balance.length).fill(0);
  const lastRfid = new Map(events.filter((e) => e.origin === 'rfid').map((e) => [e.driver, e.ref]));
  const negative = new Set();
  const latest = new Map(events.map((e) => [e.driver, e]));
  for (const e of events) if (e.at > latest.get(e.driver).at) latest.set(e.driver, e);
  const ordered = (items) =>
    items.sort((a, b) => a.at - b.at || a.driver - b.driver || (a.ref ?? 0) - (b.ref ?? 0));

  function post(driver, at, type, amount, ref) {
    balance[driver] += amount;
    ledger.push({
      driver,
      at,
      type,
      amount,
      ref,
      entry: ++entries[driver],
      balance: balance[driver],
    });
  }
  function postPoints(driver, at, type, value, ref) {
    points[driver] += value;
    loyalty.push({ driver, at, type, points: value, ref, entry: ++pointEntries[driver] });
  }
  function topup(driver, at, amount, status = 'credited', refundState = null) {
    const n = topups.length + 1;
    const usePoints = status === 'credited' && !refundState && n % 7 === 0 && points[driver] >= 500;
    const used = usePoints
      ? Math.min(Math.floor(points[driver] / 100) * 100, Math.floor(amount / 1000) * 100)
      : 0;
    topups.push({ n, driver, at, amount, status, used });
    if (status === 'credited' || status === 'refunded') {
      post(driver, at, 'top_up', amount, n);
      if (used) postPoints(driver, at, 'redeem', -used, n);
    }
    if (refundState) refunds.push({ topup: n, status: refundState, at: at + 3600 });
    if (refundState === 'done') post(driver, at + 3600, 'refund', -amount, n);
  }
  for (const d of history.drivers) {
    events.push({
      driver: d.n,
      at: history.start - 7200,
      type: 'initial',
      amount: d.n % 5 === 0 ? 500000 : 200000,
    });
    if (d.n <= 27) {
      const refundState = d.n <= 20 ? 'done' : d.n <= 25 ? 'requested' : 'failed';
      topup(
        d.n,
        history.start - 21600,
        50000,
        refundState === 'done' ? 'refunded' : 'credited',
        refundState,
      );
    }
    if (d.n <= 18)
      events.push({ driver: d.n, at: history.start + 5 * day, type: 'adjustment', amount: 15000 });
  }
  events.push({ driver: 741, at: history.start - 7200, type: 'initial', amount: 60000 });
  for (const e of ordered(events)) {
    const { driver, at, type, amount, ref } = e;
    if (type === 'initial') {
      topup(driver, at, amount);
      continue;
    }
    if (type === 'adjustment') {
      const n = adjustments.length + 1;
      adjustments.push({ n, driver, at, amount });
      post(driver, at, type, amount, n);
      continue;
    }
    const required = Math.max(50000, type === 'booking_hold' ? amount : -amount + 50000);
    const canProduceDebt =
      e.origin === 'rfid' &&
      lastRfid.get(driver) === ref &&
      negative.size < 5 &&
      latest.get(driver).at === at;
    if (canProduceDebt && -amount >= 52000) {
      const target = Math.max(50000, -amount - 1000);
      const delta = target - balance[driver];
      if (delta !== 0 && Math.abs(delta) <= 500000) {
        if (delta >= 50000) topup(driver, at - 30, delta);
      }
    }
    if (
      e.origin === 'rfid' &&
      lastRfid.get(driver) === ref &&
      negative.size < 5 &&
      balance[driver] >= 50000 &&
      balance[driver] < -amount &&
      latest.get(driver).at === at
    ) {
      negative.add(driver);
    } else if (balance[driver] < required) {
      topup(
        driver,
        at - 20,
        Math.max(required - balance[driver], driver % 4 === 0 ? 500000 : 200000),
      );
    }
    if (type === 'booking_hold') continue;
    post(driver, at, type, amount, ref);
    if (type === 'session_debit') postPoints(driver, at, 'earn', Math.floor(-amount / 1000), ref);
  }
  const attempts = topups.length;
  for (let i = 0; i < Math.round(attempts * 0.04); i++)
    topup(1 + (i % 740), history.start + (i % 80) * day + 64800, 200000, 'expired');
  for (let i = 0; i < Math.round(attempts * 0.02); i++)
    topup(1 + ((i * 3) % 740), history.start + (i % 80) * day + 64800, 500000, 'failed');
  return { topups, ledger, loyalty, refunds, adjustments };
}
