/**
 * T234 — bảng giá mẫu: cấu trúc, phủ kín 24h cho mỗi loại ngày, và `windowsFromTemplate` (giờ Việt
 * Nam, ngày thường / cuối tuần, band vắt ngày, 24 mức, nhiều ngày) đúng kiểu `splitByWindows` nhận.
 */
import { splitByWindows } from './pricing-core.js';
import {
  loadPricingTemplates,
  PRICING_TEMPLATES,
  templateBand,
  templateTariffSource,
  windowsFromTemplate,
  type PricingTemplate,
} from './pricing-templates.js';
import raw from './pricing-templates.json';

/** Thời điểm theo giờ Việt Nam (UTC+7). */
const vn = (iso: string) => new Date(`${iso}+07:00`);
const template = (id: string) => PRICING_TEMPLATES.templates.find((t) => t.id === id)!;
const clone = (): any => JSON.parse(JSON.stringify(raw));
const shape = (t: PricingTemplate, from: Date, to: Date) =>
  windowsFromTemplate(t, from, to).map((w) => ({
    label: templateBand(t, w.id)!.label,
    price: w.price,
    starts: w.starts.toISOString(),
    ends: w.ends.toISOString(),
  }));

describe('T234 bảng giá mẫu', () => {
  it('có đủ 7 mẫu, có fx, mỗi mẫu có link nguồn và phủ kín 24h (nạp không lỗi)', () => {
    expect(PRICING_TEMPLATES.templates.map((t) => t.id)).toEqual([
      'vn-3-khung',
      'vn-dong-gia',
      'cn-2-khung',
      'cn-4-khung',
      'us-tou',
      'eu-flat-per-minute',
      'eu-hourly-24',
    ]);
    expect(PRICING_TEMPLATES.fx).toMatchObject({ as_of: '2026-12-03' });
    expect(new Set(PRICING_TEMPLATES.templates.map((t) => t.region))).toEqual(
      new Set(['VN', 'CN', 'US', 'EU']),
    );
    for (const t of PRICING_TEMPLATES.templates) {
      expect(t.source).toMatch(/^https:\/\//);
      expect(`${t.note ?? ''}`).toMatch(/tham khảo/i);
    }
    // Mỗi giờ của một ngày thường và một ngày cuối tuần nằm trong đúng một cửa sổ.
    for (const t of PRICING_TEMPLATES.templates)
      for (const day of ['2026-12-02', '2026-12-05'])
        for (let m = 0; m < 1440; m += 15) {
          const at = new Date(vn(`${day}T00:00:00`).getTime() + m * 60_000);
          const hits = windowsFromTemplate(t, at, at).filter((w) => w.starts <= at && w.ends > at);
          expect(hits).toHaveLength(1);
        }
  });

  it.each([
    ['hở', (j: any) => (j.templates[1].bands[0].end = '23:00'), /hở/],
    [
      'chồng',
      (j: any) =>
        j.templates[1].bands.push({ ...j.templates[1].bands[0], start: '10:00', end: '11:00' }),
      /chồng/,
    ],
    ['giờ sai', (j: any) => (j.templates[1].bands[0].start = '24:00'), /giờ không hợp lệ/],
    ['phút lẻ sai', (j: any) => (j.templates[1].bands[0].end = '12:60'), /giờ không hợp lệ/],
    ['khoá lạ ở band', (j: any) => (j.templates[1].bands[0].colour = 'red'), /khoá lạ colour/],
    ['khoá lạ ở mẫu', (j: any) => (j.templates[1].vat = true), /khoá lạ vat/],
    ['giá không nguyên', (j: any) => (j.templates[1].bands[0].price_per_kwh_vnd = 3858.5), /price/],
    ['id trùng', (j: any) => (j.templates[1].id = j.templates[0].id), /id trùng/],
    ['region lạ', (j: any) => (j.templates[1].region = 'JP'), /region/],
    ['thiếu fx', (j: any) => delete j.fx.EUR, /fx/],
    [
      'vắt ngày với weekday',
      (j: any) =>
        (j.templates[2].bands = [
          { label: 'V', start: '22:00', end: '06:00', price_per_kwh_vnd: 1, days: 'weekday' },
          { label: 'P', start: '06:00', end: '22:00', price_per_kwh_vnd: 2, days: 'all' },
        ]),
      /vắt ngày/,
    ],
    ['cuối tuần hở', (j: any) => j.templates[0].bands.pop(), /hở lúc 240 phút \(cuối tuần\)/],
  ])('dữ liệu sai (%s) → throw lúc nạp', (_name, mutate, message) => {
    const json = clone();
    mutate(json);
    expect(() => loadPricingTemplates(json)).toThrow(message);
  });

  it('weekday / weekend xét theo ngày Việt Nam: thứ Sáu 23:30 → thứ Bảy 10:00', () => {
    // 2026-12-04 là thứ Sáu. Sau nửa đêm (giờ VN) là thứ Bảy: không còn cao điểm.
    const t = template('vn-3-khung');
    expect(shape(t, vn('2026-12-04T23:30:00'), vn('2026-12-05T10:00:00'))).toEqual([
      {
        label: 'Thấp điểm',
        price: '1653',
        starts: vn('2026-12-04T22:00:00').toISOString(),
        ends: vn('2026-12-05T04:00:00').toISOString(),
      },
      {
        label: 'Bình thường',
        price: '2755',
        starts: vn('2026-12-05T04:00:00').toISOString(),
        ends: vn('2026-12-05T22:00:00').toISOString(),
      },
    ]);
    // Cùng giờ của thứ Năm → thứ Sáu thì 09:30 là cao điểm.
    expect(
      shape(t, vn('2026-12-03T23:30:00'), vn('2026-12-04T10:00:00')).map((w) => w.label),
    ).toEqual(['Thấp điểm', 'Bình thường', 'Cao điểm']);
  });

  it('band vắt ngày 22:00–06:00: một cửa sổ liền qua nửa đêm, splitByWindows chia đúng', () => {
    const t = template('cn-2-khung');
    const start = vn('2026-12-02T21:00:00');
    const end = vn('2026-12-03T07:00:00');
    const windows = windowsFromTemplate(t, start, end);
    expect(shape(t, start, end).map((w) => [w.label, w.starts, w.ends])).toEqual([
      ['Peak', vn('2026-12-02T06:00:00').toISOString(), vn('2026-12-02T22:00:00').toISOString()],
      ['Valley', vn('2026-12-02T22:00:00').toISOString(), vn('2026-12-03T06:00:00').toISOString()],
      ['Peak', vn('2026-12-03T06:00:00').toISOString(), vn('2026-12-03T22:00:00').toISOString()],
    ]);
    // 10 giờ, 10 000 Wh đều: 1 000 / 8 000 / 1 000 Wh.
    const priced = splitByWindows({
      start,
      end,
      meterStartWh: 0n,
      meterStopWh: 10_000n,
      energyWh: 10_000n,
      windows,
      boundaryEvidence: new Map(),
      meterPoints: [
        { at: start.getTime(), wh: 0 },
        { at: end.getTime(), wh: 10_000 },
      ],
    })!;
    expect(priced.segments.map((s) => s.energy)).toEqual([1_000n, 8_000n, 1_000n]);
  });

  it('24 mức: 24 cửa sổ một giờ cho một ngày, liền nhau, đúng giá từng giờ', () => {
    const t = template('eu-hourly-24');
    const windows = windowsFromTemplate(t, vn('2026-12-02T00:00:00'), vn('2026-12-02T23:59:59'));
    expect(windows).toHaveLength(24);
    windows.forEach((w, h) => {
      expect(w.starts.getTime()).toBe(vn('2026-12-02T00:00:00').getTime() + h * 3_600_000);
      expect(w.ends.getTime() - w.starts.getTime()).toBe(3_600_000);
      expect(w.price).toBe(String(t.bands[h]!.price_per_kwh_vnd));
    });
  });

  it('phiên nhiều ngày: cửa sổ sắp theo thời gian, liền nhau, phủ hết khoảng', () => {
    for (const t of PRICING_TEMPLATES.templates) {
      const start = vn('2026-12-03T13:17:00');
      const end = vn('2026-12-07T08:05:00');
      const windows = windowsFromTemplate(t, start, end);
      expect(windows[0]!.starts.getTime()).toBeLessThanOrEqual(start.getTime());
      expect(windows.at(-1)!.ends.getTime()).toBeGreaterThan(end.getTime());
      for (let i = 1; i < windows.length; i++)
        expect(windows[i]!.starts.getTime()).toBe(windows[i - 1]!.ends.getTime());
    }
  });

  it('nguồn mẫu: giờ CSMS lấy đúng một band lúc bắt đầu, không dùng bằng chứng biên', async () => {
    const source = templateTariffSource(template('us-tou'));
    expect(source.boundaryEvidence).toBe(false);
    const c = {} as never;
    expect(await source.receipt(c, vn('2026-12-02T16:00:00'))).toEqual({
      id: 'us-tou#2',
      price: '13986',
    });
    expect(await source.receipt(c, vn('2026-12-02T15:59:59'))).toMatchObject({ id: 'us-tou#1' });
  });
});
