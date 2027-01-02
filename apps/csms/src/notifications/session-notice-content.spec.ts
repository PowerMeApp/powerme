/**
 * T271-B — nội dung 4 loại thông báo (hàm thuần). Giờ có múi `+07:00`, không phụ thuộc máy chạy test.
 */
import {
  chargingEndedContent,
  feeStartedContent,
  graceEndingContent,
  targetSocContent,
  vnd,
  vnTime,
} from './session-notice-content.js';

const at = (s: string) => new Date(`2026-12-10T${s}:00+07:00`);
const place = (now: string, siteName = 'Trạm Lê Lợi') => ({
  siteName,
  connectorNo: 2,
  now: at(now),
});
const fee = (startsAt: string, rate = 1_000) => ({ startsAt: at(startsAt), rate });

describe('định dạng', () => {
  it('giờ VN HH:mm; khác ngày thì thêm dd/MM', () => {
    expect(vnTime(at('10:10'), at('10:00'))).toBe('10:10');
    expect(vnTime(new Date('2026-12-10T17:05:00Z'), at('23:58'))).toBe('00:05 11/12');
    // Nửa đêm theo giờ VN, không theo UTC: 06:30 VN = 23:30 UTC hôm trước.
    expect(vnTime(at('06:30'), at('06:00'))).toBe('06:30');
  });

  it('tiền có dấu chấm ngăn nghìn', () => {
    expect(vnd(0)).toBe('0');
    expect(vnd(1_000)).toBe('1.000');
    expect(vnd(1_000_000)).toBe('1.000.000');
    expect(vnd(950)).toBe('950');
  });
});

describe('nội dung từng loại', () => {
  it('target_soc_reached', () => {
    expect(targetSocContent(place('10:00'), 80)).toEqual({
      title: 'Pin đã đạt mức đặt trước',
      body: 'Xe tại Trạm Lê Lợi, súng 2 đã đạt 80%.',
    });
  });

  it('charging_ended có thu phí', () => {
    expect(chargingEndedContent(place('10:00'), fee('10:10'))).toEqual({
      title: 'Xe đã ngừng sạc',
      body:
        'Trạm Lê Lợi, súng 2. Vui lòng rút súng trước 10:10 để không bị tính phí chiếm chỗ. ' +
        'Từ 10:10: 1.000 đ/phút.',
    });
  });

  it('charging_ended không thu phí: không nhắc tới phí', () => {
    const c = chargingEndedContent(place('10:00'), null);
    expect(c.body).toBe('Trạm Lê Lợi, súng 2. Vui lòng rút súng khi thuận tiện.');
    expect(c.body).not.toMatch(/phí|đ\/phút/);
  });

  it('charging_ended tới muộn, đã qua giờ tính phí: không viết "rút trước {giờ đã qua}"', () => {
    const c = chargingEndedContent(place('10:12'), fee('10:10'));
    expect(c.body).toBe(
      'Trạm Lê Lợi, súng 2. Phí chiếm chỗ đã tính từ 10:10, 1.000 đ/phút. Vui lòng rút súng.',
    );
    expect(c.body).not.toMatch(/trước/);
  });

  it('idle_grace_ending ghi giờ cụ thể, không "còn 2 phút"', () => {
    const c = graceEndingContent(place('10:08'), fee('10:10'));
    expect(c).toEqual({
      title: 'Sắp tính phí chiếm chỗ',
      body:
        'Trạm Lê Lợi, súng 2. Phí bắt đầu lúc 10:10, 1.000 đ/phút. ' +
        'Rút súng trước giờ này để không mất phí.',
    });
    expect(c.body).not.toMatch(/còn 2 phút/);
  });

  it('idle_fee_started: mức hiện tại và trần', () => {
    expect(feeStartedContent(place('11:15'), fee('10:10', 2_000), 1_000_000)).toEqual({
      title: 'Đang tính phí chiếm chỗ',
      body:
        'Trạm Lê Lợi, súng 2. Phí tính từ 10:10, hiện 2.000 đ/phút, tối đa 1.000.000 đ. ' +
        'Vui lòng rút súng.',
    });
  });

  it('qua nửa đêm: giờ tính phí sang ngày sau có ngày', () => {
    const c = chargingEndedContent(place('23:55'), {
      startsAt: new Date('2026-12-10T17:05:00Z'),
      rate: 1_000,
    });
    expect(c.body).toContain('trước 00:05 11/12');
  });

  it('tên trạm dài bị cắt, tiêu đề ≤ 120 và nội dung ≤ 500', () => {
    const long = 'Trạm sạc '.repeat(100);
    for (const c of [
      targetSocContent(place('10:00', long), 100),
      chargingEndedContent(place('10:00', long), fee('10:10', 1_000_000_000)),
      graceEndingContent(place('10:00', long), fee('10:10', 1_000_000_000)),
      feeStartedContent(place('10:00', long), fee('10:10', 1_000_000_000), 1_000_000_000),
    ]) {
      expect(c.title.length).toBeLessThanOrEqual(120);
      expect([...c.body].length).toBeLessThanOrEqual(500);
      expect(c.body).toContain('…, súng 2');
    }
  });

  it('không chứa số dư hay thông tin cá nhân', () => {
    const all = [
      targetSocContent(place('10:00'), 80),
      chargingEndedContent(place('10:00'), fee('10:10')),
      graceEndingContent(place('10:08'), fee('10:10')),
      feeStartedContent(place('10:10'), fee('10:10'), 1_000_000),
    ]
      .map((c) => `${c.title} ${c.body}`)
      .join(' ');
    expect(all).not.toMatch(/số dư|@|\+84|ví/i);
  });
});
