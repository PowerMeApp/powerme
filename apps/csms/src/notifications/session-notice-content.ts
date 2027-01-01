/**
 * T271-B (BR-P68, ADR-0033) — nội dung push / email của 4 loại thông báo theo phiên. Hàm thuần.
 *
 * - Giờ Việt Nam `HH:mm`; khác ngày với lúc soạn thì thêm ` dd/MM`. Tiền `1.000 đ`.
 * - Ghi giờ cụ thể, không ghi "còn 2 phút": thông báo có thể tới muộn. Lúc gửi soạn lại (kiểm lại trước
 *   khi gửi), nên lần thử lại sau giờ tính phí không viết "rút trước {giờ đã qua}".
 * - Chỉ tên trạm, số súng, giờ, mức phí: không số dư, không thông tin cá nhân.
 * - Tên trạm dài quá `MAX_STATION` ký tự thì cắt, để tiêu đề ≤ 120 và nội dung ≤ 500 (CHECK của 0059).
 */

export interface NoticeContent {
  title: string;
  body: string;
}

export interface NoticePlace {
  siteName: string;
  connectorNo: number;
  /** Lúc soạn (để biết có cần ghi ngày không). */
  now: Date;
}

/** Mức phí chiếm chỗ của phiên dùng trong câu. */
export interface NoticeFee {
  /** Lúc bắt đầu tính phí (`fee_starts_at`). */
  startsAt: Date;
  /** Đồng / phút. */
  rate: number;
}

const MAX_STATION = 80;
const VN_OFFSET_MS = 7 * 3600_000;

const pad = (n: number) => String(n).padStart(2, '0');

/** `HH:mm` giờ Việt Nam; khác ngày (giờ VN) với `now` thì thêm ` dd/MM`. */
export function vnTime(t: Date, now: Date): string {
  const v = new Date(t.getTime() + VN_OFFSET_MS);
  const n = new Date(now.getTime() + VN_OFFSET_MS);
  const hm = `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
  const sameDay =
    v.getUTCFullYear() === n.getUTCFullYear() &&
    v.getUTCMonth() === n.getUTCMonth() &&
    v.getUTCDate() === n.getUTCDate();
  return sameDay ? hm : `${hm} ${pad(v.getUTCDate())}/${pad(v.getUTCMonth() + 1)}`;
}

/** Số nguyên đồng, dấu chấm ngăn nghìn: `1000` → `1.000`. */
export function vnd(n: number): string {
  const s = String(Math.abs(Math.trunc(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return n < 0 ? `-${s}` : s;
}

function station(p: NoticePlace): string {
  const name = p.siteName.trim().replace(/\s+/g, ' ') || 'Trạm sạc';
  const chars = [...name];
  const short = chars.length > MAX_STATION ? `${chars.slice(0, MAX_STATION - 1).join('')}…` : name;
  return `${short}, súng ${p.connectorNo}`;
}

export function targetSocContent(p: NoticePlace, percent: number): NoticeContent {
  return {
    title: 'Pin đã đạt mức đặt trước',
    body: `Xe tại ${station(p)} đã đạt ${Math.round(percent)}%.`,
  };
}

/** `fee` null = phiên không thu phí chiếm chỗ: không nhắc tới phí. */
export function chargingEndedContent(p: NoticePlace, fee: NoticeFee | null): NoticeContent {
  const title = 'Xe đã ngừng sạc';
  if (!fee) return { title, body: `${station(p)}. Vui lòng rút súng khi thuận tiện.` };
  const at = vnTime(fee.startsAt, p.now);
  // Tới muộn, đã qua giờ tính phí: không viết "rút trước {giờ đã qua}".
  if (p.now.getTime() >= fee.startsAt.getTime())
    return {
      title,
      body: `${station(p)}. Phí chiếm chỗ đã tính từ ${at}, ${vnd(fee.rate)} đ/phút. Vui lòng rút súng.`,
    };
  return {
    title,
    body:
      `${station(p)}. Vui lòng rút súng trước ${at} để không bị tính phí chiếm chỗ. ` +
      `Từ ${at}: ${vnd(fee.rate)} đ/phút.`,
  };
}

export function graceEndingContent(p: NoticePlace, fee: NoticeFee): NoticeContent {
  const at = vnTime(fee.startsAt, p.now);
  return {
    title: 'Sắp tính phí chiếm chỗ',
    body:
      `${station(p)}. Phí bắt đầu lúc ${at}, ${vnd(fee.rate)} đ/phút. ` +
      'Rút súng trước giờ này để không mất phí.',
  };
}

/** `fee.rate` = mức đang áp lúc gửi (`idle.rate_vnd_per_minute`), không phải mức của phút đầu. */
export function feeStartedContent(p: NoticePlace, fee: NoticeFee, capVnd: number): NoticeContent {
  return {
    title: 'Đang tính phí chiếm chỗ',
    body:
      `${station(p)}. Phí tính từ ${vnTime(fee.startsAt, p.now)}, hiện ${vnd(fee.rate)} đ/phút, ` +
      `tối đa ${vnd(capVnd)} đ. Vui lòng rút súng.`,
  };
}
