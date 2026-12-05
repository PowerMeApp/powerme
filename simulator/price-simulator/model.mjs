export const money = (value) =>
  new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value);
export const vietnamTime = (value) =>
  new Date(value).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  });

export function profileInput({ start, end, amount, mode, tariffs }) {
  const from = new Date(start + ':00+07:00');
  const to = new Date(end + ':00+07:00');
  const span = to.getTime() - from.getTime();
  const quantity = Number(amount);
  const valid = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
    const utc = new Date(value + ':00Z');
    return Number.isFinite(utc.getTime()) && utc.toISOString().slice(0, 16) === value;
  };
  if (!valid(start) || !valid(end) || !Number.isFinite(span) || span <= 0 || span > 7 * 86400000)
    throw new Error('Chọn thời gian kết thúc sau bắt đầu, tối đa 7 ngày.');
  if (!['energy', 'power'].includes(mode) || !Number.isFinite(quantity) || quantity <= 0)
    throw new Error('Nhập điện năng hoặc công suất lớn hơn 0.');
  const wh = Math.round(quantity * (mode === 'power' ? span / 3600000 : 1) * 1000);
  if (wh < 1 || wh > 10000000) throw new Error('Điện năng phải từ 0,001 đến 10.000 kWh.');
  if (!tariffs.length || tariffs.length > 8 || new Set(tariffs).size !== tariffs.length)
    throw new Error('Chọn từ 1 đến 8 biểu giá để so sánh.');
  return {
    source: { profile: { start: start + ':00+07:00', end: end + ':00+07:00', energy_wh: wh } },
    tariffs,
  };
}
