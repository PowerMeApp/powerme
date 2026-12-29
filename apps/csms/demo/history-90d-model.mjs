import {
  VEHICLES,
  chargePower,
  chargerLimits,
  compatible,
} from '../../../simulator/d1-hmi/power-model.mjs';

const D1 = 'RHDC60K-D1';
const DC120 = 'RHDC120K-D1';
const DC160 = 'RHDC160K-D1';
const YJ80 = 'RHDC80K-YJ-EU';
const YJ120 = 'RHDC120K-YJ-EU';
const AC22 = 'AC-22';
const modelOverrides = {
  'AC-7': { kw: 7, types: ['type2', 'type2'], amps: 32 },
  'AC-22': { kw: 22, types: ['type2', 'type2'], amps: 32 },
  'DEMO-DC50-MIX': { kw: 50, types: ['ccs2', 'chademo'], amps: 125 },
};

export const sites = [
  ['HCM-APP-Q1-01', 1, 'office', 13, [DC120, AC22], 'Bến Thành', 10.7725, 106.698],
  ['HCM-APP-Q3-01', 1, 'office', 5, ['DEMO-DC50-MIX'], 'Hồ Con Rùa', 10.7827, 106.6959],
  ['HCM-APP-Q10-01', 1, 'mall', 1.6, ['AC-7'], 'Vạn Hạnh', 10.7706, 106.6694],
  ['HCM-APP-PN-01', 1, 'homes', 5, [D1], 'Phan Xích Long', 10.8008, 106.6874],
  ['HCM-APP-BT-01', 1, 'homes', 28, [DC120, DC160], 'Landmark 81', 10.795, 106.722],
  ['HCM-APP-TB-01', 1, 'hub', 14, [YJ80], 'Cộng Hòa', 10.8012, 106.6527],
  ['HCM-APP-Q7-01', 1, 'mall', 11, [DC160], 'Crescent Mall', 10.7293, 106.7189],
  ['HCM-GV-01', 1, 'homes', 9, [DC120], 'Gò Vấp', 10.833, 106.666],
  ['HCM-APP-TD-01', 4, 'homes', 7, [D1, AC22], 'Thảo Điền', 10.808, 106.733],
  ['HCM-APP-TD-02', 4, 'homes', 8, [D1, AC22], 'Grand Park', 10.8429, 106.8382],
  ['HCM-APP-TD-03', 4, 'office', 1.1, [D1], 'Nhà Văn hóa Sinh viên', 10.874, 106.801],
  ['HCM-APP-TD-04', 4, 'hub', 8, [DC120], 'Metro Làng Đại học', 10.8736, 106.8025],
  ['HCM-TD-05', 4, 'office', 7, [D1], 'Khu Công nghệ cao', 10.853, 106.785],
  ['HCM-TD-06', 4, 'homes', 8, [YJ120], 'Linh Đông', 10.851, 106.74],
  ['HN-CG-01', 2, 'office', 12, [DC120], 'Cầu Giấy', 21.035, 105.791],
  ['HN-HD-01', 2, 'homes', 8, [YJ120], 'Hà Đông', 20.97, 105.775],
  ['HN-LB-01', 2, 'hub', 5, [YJ80], 'Long Biên', 21.039, 105.892],
  ['HN-MD-01', 2, 'mall', 9, [DC160, AC22], 'Mỹ Đình', 21.023, 105.766],
  ['HN-HBT-01', 2, 'office', 7, [D1], 'Hai Bà Trưng', 21.011, 105.851],
  ['HN-TX-01', 2, 'homes', 24, [YJ120, D1], 'Thanh Xuân', 20.998, 105.818],
  ['HP-LC-01', 2, 'homes', 7, [D1], 'Lê Chân', 20.84, 106.684],
  ['HP-NQ-01', 2, 'mall', 8, [DC120], 'Ngô Quyền', 20.858, 106.699],
  ['HP-HA-01', 2, 'hub', 4.5, [YJ80], 'Hải An', 20.821, 106.727],
  ['DN-HC-01', 3, 'mall', 6, [D1], 'Hải Châu', 16.061, 108.222],
  ['DN-LC-01', 3, 'hub', 6.5, [D1], 'Liên Chiểu', 16.071, 108.156],
  ['DN-ST-01', 3, 'homes', 5, [DC120], 'Sơn Trà', 16.073, 108.241, 45],
  ['CT-NK-01', 3, 'mall', 7, [D1], 'Ninh Kiều', 10.037, 105.782],
  ['CT-CR-01', 3, 'homes', 5, [D1], 'Cái Răng', 10.01, 105.797, 50],
].map(([code, operator, audience, daily, models, name, lat, lon, opens = 0], index) => ({
  code,
  operator,
  audience,
  daily,
  models,
  name,
  lat,
  lon,
  opens,
  city: code.split('-')[0],
  index,
}));

export const extraModels = Object.entries(modelOverrides).map(([code, model]) => ({
  code,
  ...model,
}));
export const day = 86_400;
const baseHours = [
  0.6, 0.4, 0.3, 0.3, 0.5, 1, 1.6, 2.4, 3, 3.4, 3.8, 4.2, 4.4, 4, 3.8, 4, 4.6, 6, 7.2, 7.6, 7, 5.6,
  3.4, 1.6,
];
export const periods = [
  ['00:00', '06:00', 0, 360, [1, 2, 3, 4, 5, 6, 7], 'off_peak', 2800, 2400],
  ['06:00', '17:30', 360, 1050, [1, 2, 3, 4, 5, 6], 'normal', 3800, 3800],
  ['17:30', '22:30', 1050, 1350, [1, 2, 3, 4, 5, 6], 'peak', 5500, 5500],
  ['22:30', '24:00', 1350, 1440, [1, 2, 3, 4, 5, 6], 'normal', 3800, 3800],
  ['06:00', '24:00', 360, 1440, [7], 'normal', 3800, 3800],
].map(([start, end, from, to, days, band, first, second], i) => ({
  start,
  end,
  from,
  to,
  days,
  band,
  first,
  second,
  i,
}));

export function anchorTime(anchor) {
  const t = Date.parse(anchor + 'T00:00:00+07:00') / 1000;
  if (
    !/^\d{4}-\d\d-\d\d$/.test(anchor) ||
    !Number.isFinite(t) ||
    new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10) !== anchor ||
    t > Date.now() / 1000
  ) {
    throw new Error(
      'Ngày neo phải là ngày hợp lệ (YYYY-MM-DD), không sau hôm nay theo giờ Việt Nam.',
    );
  }
  return t;
}

function randomSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let result = Math.imul(state ^ (state >>> 15), state | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function choose(list, weight, random) {
  let remaining = random() * list.reduce((sum, item) => sum + weight(item), 0);
  return list.find((item) => (remaining -= weight(item)) < 0) ?? list.at(-1);
}

function shuffled(list, random) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function weekday(timestamp) {
  return new Date((timestamp + 7 * 3600) * 1000).getUTCDay() || 7;
}

export function tariffAt(anchor, t) {
  const minute = Math.floor(((((t - anchor) % day) + day) % day) / 60);
  const p = periods.find(
    (period) => minute >= period.from && minute < period.to && period.days.includes(weekday(t)),
  );
  const version = t < anchor - 30 * day ? 1 : 2;
  return { ...p, version, rate: version === 1 ? p.first : p.second };
}

function hourWeight(hour, audience, after) {
  const local = {
    office: hour >= 8 && hour < 17 ? 1.5 : 0.7,
    homes: hour >= 18 || hour < 6 ? 1.5 : 0.8,
    mall: hour >= 22 || hour < 7 ? 0 : hour >= 17 ? 1.5 : 1,
    hub: hour >= 21 || hour < 7 ? 1.5 : 1,
  };
  return baseHours[hour] * local[audience] * (hour < 6 && after ? 1.8 : 1);
}

function createDrivers(random) {
  const cities = shuffled(
    [
      ['HCM', 400],
      ['HN', 178],
      ['HP', 59],
      ['DN', 59],
      ['CT', 44],
    ].flatMap(([city, n]) => Array(n).fill(city)),
    random,
  );
  const weights = shuffled(
    [
      [95, 85],
      [28, 370],
      [7, 285],
    ].flatMap(([weight, n]) => Array(n).fill(weight)),
    random,
  );
  const models = shuffled(
    [
      ['vf5', 200],
      ['vf3', 126],
      ['vf6', 118],
      ['vf8', 89],
      ['atto3', 74],
      ['m6', 59],
      ['ex2', 44],
      ['ioniq5', 30],
    ].flatMap(([id, n]) => Array(n).fill(id)),
    random,
  );
  const rfids = new Set(shuffled(Array.from(cities.keys()), random).slice(0, 140));
  const second = new Set(shuffled(Array.from(cities.keys()), random).slice(0, 50));
  return cities.map((city, index) => ({
    n: index + 1,
    city,
    weight: weights[index],
    rfid: rfids.has(index),
    busy: 0,
    name:
      ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Võ'][Math.floor(random() * 6)] +
      ' ' +
      ['Minh An', 'Thanh Bình', 'Anh Duy', 'Thu Hà', 'Hải Linh', 'Gia Hân', 'Đức Huy', 'Quỳnh Mai'][
        Math.floor(random() * 8)
      ],
    vehicle: VEHICLES.find((v) => v.id === models[index]),
    second: second.has(index) ? VEHICLES[Math.floor(random() * VEHICLES.length)] : null,
  }));
}

export function buildHistory(anchor, seed = 247) {
  const end = anchorTime(anchor);
  const start = end - 90 * day;
  const random = randomSource(seed);
  const drivers = createDrivers(random);
  const arrivals = new Map();
  const inventory = sites.map((s) => ({
    ...s,
    people: drivers.filter((d) => d.city === s.city),
    points: s.models.map((code, i) => {
      const hw = chargerLimits(code);
      const model = modelOverrides[code] ?? {
        kw: hw.ratedKw,
        amps: hw.gunMaxA,
        types: ['ccs2', 'ccs2'],
      };
      return {
        key: (s.index + 1) * 10 + i + 1,
        code,
        ...model,
        guns: model.types.map((type, i) => ({ type, no: i + 1, busy: 0, wh: 100_000 })),
      };
    }),
  }));
  const sessions = [];
  const active = new Set();
  const dense = Array(3).fill(0);
  let nextId = 0;
  for (let offset = 0; offset < 90; offset++) {
    const date = start + offset * day;
    for (const site of inventory) {
      if (offset < site.opens || (site.code === 'HCM-APP-PN-01' && offset >= 70 && offset < 72))
        continue;
      const dow = weekday(date);
      const growth = site.opens ? Math.min(1, 0.3 + ((offset - site.opens) / 30) * 0.7) : 1;
      const factor =
        (dow === 5 || dow === 6 ? 1.15 : dow === 7 ? 1.05 : 1) * (0.9 + (offset * 0.2) / 89);
      const promo = site.city === 'HN' && offset >= 30 && offset < 44;
      const demand = site.daily * factor * growth * (promo ? 1.22 : 1);
      const count = Math.floor(demand + random());
      for (let i = 0; i < count; i++) {
        const hour = choose(
          baseHours.map((_, h) => h),
          (h) => hourWeight(h, site.audience, offset >= 60),
          random,
        );
        const t = date + hour * 3600 + Math.floor(random() * 120) * 30;
        if (t >= end - 300) continue;
        const list = arrivals.get(t) ?? [];
        list.push(site);
        arrivals.set(t, list);
      }
    }
  }

  function finish(s, t) {
    active.delete(s);
    s.stopped = t;
    s.energy = Math.round(s.wh);
    s.gun.wh += s.energy;
    s.gun.busy = t + (s.fault ? (s.point.code === YJ80 ? 7200 : 3600) : 60);
    s.driver.busy = t + 60;
    s.segments.at(-1).end = t;
    let allocated = 0;
    for (const seg of s.segments) {
      const until = Math.round(seg.whAtEnd);
      seg.wh = until - allocated;
      allocated = until;
    }
    s.samples.push([t, s.energy, null, null, null, s.soc, null]);
  }

  for (let t = start; t < end; t += 30) {
    const charging = new Map();
    for (const s of active) {
      if (s.wh >= s.goalWh - 0.0001 || t >= s.stopBy) {
        finish(s, t);
      } else {
        charging.set(s.point.key, (charging.get(s.point.key) ?? 0) + 1);
      }
    }
    for (const site of arrivals.get(t) ?? []) {
      const source = random();
      const origin = source < 0.02 ? 'free_vend' : source < 0.2 ? 'rfid' : 'app_qr';
      const candidates = site.people.filter((d) => d.busy <= t && (origin !== 'rfid' || d.rfid));
      const available = site.points.flatMap((p) =>
        p.guns
          .filter((g) => g.busy <= t && g.type !== 'chademo')
          .map((g) => ({ point: p, gun: g })),
      );
      const plug = choose(available, (x) => (x.gun.type === 'type2' ? 0.35 : 1), random);
      if (!plug) continue;
      const { point, gun } = plug;
      const driver = choose(
        candidates.filter(
          (d) => compatible(d.vehicle, gun) || (d.second && compatible(d.second, gun)),
        ),
        (d) => d.weight,
        random,
      );
      if (!driver) continue;
      const vehicle =
        driver.second &&
        compatible(driver.second, gun) &&
        (random() < 0.25 || !compatible(driver.vehicle, gun))
          ? driver.second
          : driver.vehicle;
      const current = gun.type === 'type2' ? 'ac' : 'dc';
      const failed =
        random() < (point.code === YJ80 ? (site.code === 'HCM-APP-TB-01' ? 0.023 : 0.055) : 0.02);
      const fault = !failed && t < end - 7500 && random() < (point.code === YJ80 ? 0.085 : 0.012);
      const offline = !failed && !fault && random() < 0.015;
      const age = Math.floor((end - t) / day);
      const denseIndex = 2 - age;
      const sampleSec =
        !failed &&
        current === 'dc' &&
        origin !== 'free_vend' &&
        denseIndex >= 0 &&
        dense[denseIndex] < 10
          ? 30
          : current === 'dc'
            ? 300
            : 900;
      if (sampleSec === 30) dense[denseIndex]++;
      const special = sampleSec === 30 ? dense[denseIndex] % 3 : -1;
      const from = Math.min(
        75,
        Math.max(
          5,
          32 +
            14 *
              Math.sqrt(-2 * Math.log(Math.max(random(), 1e-9))) *
              Math.cos(2 * Math.PI * random()),
        ),
      );
      const target = choose(
        [
          [80, 0.55],
          [90, 0.15],
          [100, 0.12],
          [Math.min(100, from + 25), 0.18],
        ],
        ([, weight]) => weight,
        random,
      )[0];
      const stopBy = Math.min(
        end - 60,
        site.code === 'HCM-APP-PN-01' && t < start + 70 * day ? start + 70 * day - 60 : Infinity,
        t + (fault ? (10 + Math.floor(random() * 25)) * 60 : current === 'ac' ? 4 * 3600 : 7200),
      );
      const s = {
        n: ++nextId,
        point,
        gun,
        site,
        driver,
        vehicle,
        origin,
        failed,
        fault,
        offline,
        sampleSec,
        special,
        start: t,
        stopBy,
        from,
        meter: gun.wh,
        wh: 0,
        soc: from,
        capacity: vehicle.usableKwh * 1000,
        goalWh: (target - from) * vehicle.usableKwh * 10,
        samples: [],
        segments: [],
      };
      sessions.push(s);
      if (failed) {
        s.stopped = t + 30;
        s.energy = 0;
        gun.busy = t + 60;
        driver.busy = t + 60;
        continue;
      }
      gun.busy = Infinity;
      driver.busy = Infinity;
      active.add(s);
      charging.set(point.key, (charging.get(point.key) ?? 0) + 1);
    }
    const price = active.size ? tariffAt(end, t) : null;
    for (const s of active) {
      const power = chargePower({
        vehicle: s.vehicle,
        soc: s.soc,
        current: s.gun.type === 'type2' ? 'ac' : 'dc',
        offeredKw: s.point.kw / charging.get(s.point.key),
        gunMaxA: s.point.amps,
        gunMaxKw: s.special === 1 ? Math.min(25, s.point.kw) : s.point.kw,
        profileCapKw: s.special === 2 ? 18 : undefined,
      });
      const last = s.segments.at(-1);
      if (!last || last.period !== price.i || last.version !== price.version) {
        if (last) last.end = t;
        s.segments.push({
          period: price.i,
          version: price.version,
          rate: price.rate,
          start: t,
          whAtEnd: s.wh,
        });
      }
      if ((t - s.start) % s.sampleSec === 0 || last !== s.segments.at(-1)) {
        s.samples.push([
          t,
          Math.round(s.wh),
          power.kw,
          power.v,
          power.a,
          s.soc,
          power.powerOfferedKw,
        ]);
      }
      s.wh += Math.min(s.goalWh - s.wh, (power.kw * 1000) / 120);
      s.soc = s.from + (s.wh / s.capacity) * 100;
      s.segments.at(-1).whAtEnd = s.wh;
    }
  }
  const review = new Set(
    sessions
      .filter((s) => !s.failed && !s.fault && s.origin === 'app_qr' && s.start >= end - day)
      .slice(-10)
      .map((s) => s.n),
  );
  return { start, end, drivers, inventory, sessions, review };
}
