/**
 * T236 — che thông tin cá nhân (PII) của tài xế trên Operator / Admin API (phương án b).
 * Một chỗ duy nhất: mọi route dựng JSON có họ tên, email, SĐT, biển số, UID thẻ / id_tag của tài
 * xế gọi các hàm dưới đây. Tiền tố `***` có độ dài cố định để không lộ độ dài chuỗi gốc.
 * Driver API (tài xế xem dữ liệu của mình) và tài khoản staff / admin KHÔNG đi qua đây.
 *
 * Tìm kiếm đi kèm (`driverMatchSql`): email / SĐT / biển số / UID thẻ phải khớp CHÍNH XÁC, chỉ họ
 * tên được khớp một phần — để không dò được dữ liệu đầy đủ từ bản che bằng cách thử dần.
 */
import { normalizePhoneNumber } from '../driver/phone-number.js';

const MASK = '***';
const graphemes = new Intl.Segmenter('vi', { granularity: 'grapheme' });

function split(s: string): string[] {
  return [...graphemes.segment(s.normalize('NFC'))].map((g) => g.segment);
}

/** `***` + `keep` ký tự cuối; chuỗi không dài hơn `keep` → chỉ `***`. */
function tail(s: string | null | undefined, keep: number): string | null {
  if (s === null || s === undefined) return null;
  const g = split(s);
  return g.length <= keep ? MASK : MASK + g.slice(-keep).join('');
}

/** `Nguyễn Văn A` → `N*** V*** A`: ký tự đầu mỗi từ, từ dài hơn 1 ký tự thêm `***`. */
export function maskName(s: string | null | undefined): string | null {
  if (s === null || s === undefined) return null;
  const words = s.normalize('NFC').trim().split(/\s+/u).filter(Boolean);
  if (!words.length) return MASK;
  return words
    .map((w) => {
      const g = split(w);
      return g.length > 1 ? g[0] + MASK : w;
    })
    .join(' ');
}

/** `an.nguyen@gmail.com` → `a***@gmail.com`; không có `@` / phần tên ≤ 1 ký tự → không lộ phần tên. */
export function maskEmail(s: string | null | undefined): string | null {
  if (s === null || s === undefined) return null;
  const at = s.lastIndexOf('@');
  const domain = at >= 0 ? s.slice(at + 1) : '';
  if (at < 1 || !domain) return MASK;
  const local = split(s.slice(0, at));
  return (local.length > 1 ? local[0] : '') + MASK + '@' + domain;
}

/** `+84901234512` → `***512`. */
export const maskPhone = (s: string | null | undefined) => tail(s, 3);
/** `51A-123.45` → `***.45`. */
export const maskPlate = (s: string | null | undefined) => tail(s, 3);
/** UID thẻ RFID / `id_tag`: `***` + 4 ký tự cuối. */
export const maskTag = (s: string | null | undefined) => tail(s, 4);

/** Che các trường có mặt của một object tài xế lồng trong JSON (giữ nguyên tên trường và kiểu). */
export function maskDriver<T extends PiiFields | null | undefined>(d: T): T {
  if (!d) return d;
  const out: PiiFields = { ...d };
  if ('full_name' in d) out.full_name = maskName(d.full_name);
  if ('email' in d) out.email = maskEmail(d.email);
  if ('phone_number' in d) out.phone_number = maskPhone(d.phone_number);
  return out as T;
}
type PiiFields = { full_name?: string | null; email?: string | null; phone_number?: string | null };

/** `%` `_` `\` thành ký tự thường cho `ILIKE … ESCAPE E'\\'`. */
export function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, '\\$&');
}

/** Khoá so biển số như `PLATE_KEY_SQL` (migration 0018); null nếu chuỗi không thể là biển số. */
export function plateKey(q: string): string | null {
  const key = q
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return key.length >= 5 && key.length <= 12 && /[0-9]/.test(key) ? key : null;
}

/** 5 tham số của `driverMatchSql`, theo thứ tự. `q` đã trim. */
export function driverMatchParams(q: string): (string | null)[] {
  return [q.toLowerCase(), normalizePhoneNumber(q), plateKey(q), q, '%' + escapeLike(q) + '%'];
}

/**
 * Điều kiện "tài xế `u` khớp `q`" (T236): email chính xác (không phân biệt hoa thường), SĐT chính xác
 * sau chuẩn hoá BE-30, một xe (kể cả đã gỡ) có khoá biển số trùng, một thẻ RFID có UID trùng, hoặc
 * họ tên chứa `q`. `first` = số thứ tự của tham số đầu tiên trong 5 tham số `driverMatchParams`.
 */
export function driverMatchSql(u: string, first: number): string {
  const [email, phone, plate, uid, name] = [0, 1, 2, 3, 4].map((i) => '$' + (first + i));
  return `(lower(${u}.email)=${email}::text
    OR (${phone}::text IS NOT NULL AND ${u}.phone_number=${phone}::text)
    OR (${plate}::text IS NOT NULL AND EXISTS (SELECT 1 FROM vehicles pv WHERE pv.driver_id=${u}.id
        AND upper(regexp_replace(pv.plate_number,'[^A-Za-z0-9]','','g'))=${plate}::text))
    OR EXISTS (SELECT 1 FROM rfid_cards pc WHERE pc.driver_id=${u}.id AND pc.card_identifier=${uid}::text)
    OR ${u}.full_name ILIKE ${name}::text ESCAPE E'\\\\')`;
}
