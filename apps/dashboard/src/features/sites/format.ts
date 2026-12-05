/**
 * "Trạm & trụ" (QA-25): client rules matching the CSMS (`admin-sites.ts`), error text and the
 * plain-text block of new credentials.
 */
import type { AdminSite, ProvisionedChargePoint, ProvisionItem } from '@powerme/shared';
import { errorMessage, type ApiError } from '../../core/api/api';
import { credentialText } from '../chargePoints/Credential';

export const MAX_CHARGE_POINTS = 20;
export const MAX_SITE_CODE = 20;
export const MAX_SITE_NAME = 120;
export const MAX_ADDRESS = 300;
export const SITE_CODE_RE = /^[A-Z]{2,4}(?:-[A-Z0-9]{1,8}){1,3}$/;

/** One row of the order being edited; `count` stays text until sent. */
export interface OrderRow {
  key: number;
  model_code: string;
  count: string;
}

export interface SiteFormValues {
  site_code: string;
  site_name: string;
  address: string;
  latitude: string;
  longitude: string;
}

export type SiteFormErrors = Partial<Record<keyof SiteFormValues | 'order', string>>;

export const orderTotal = (rows: OrderRow[]) =>
  rows.reduce((n, r) => n + (/^\d+$/.test(r.count.trim()) ? Number(r.count.trim()) : 0), 0);

/** Order rows → request items, or a Vietnamese message. `min` is 0 when creating, 1 when adding. */
export function parseOrder(
  rows: OrderRow[],
  min: 0 | 1,
): { ok: true; items: ProvisionItem[] } | { ok: false; message: string } {
  const items: ProvisionItem[] = [];
  for (const r of rows) {
    if (!r.model_code) return { ok: false, message: 'Chọn model cho từng dòng' };
    const t = r.count.trim();
    if (!/^\d+$/.test(t) || Number(t) < 1)
      return { ok: false, message: 'Số lượng mỗi dòng phải là số nguyên từ 1' };
    items.push({ model_code: r.model_code, count: Number(t) });
  }
  if (new Set(items.map((i) => i.model_code)).size !== items.length)
    return { ok: false, message: 'Mỗi model chỉ chọn một lần, hãy gộp số lượng' };
  const total = items.reduce((n, i) => n + i.count, 0);
  if (total > MAX_CHARGE_POINTS)
    return { ok: false, message: `Tối đa ${MAX_CHARGE_POINTS} trụ mỗi lần` };
  if (total < min) return { ok: false, message: 'Thêm ít nhất một trụ' };
  return { ok: true, items };
}

const coord = (s: string, limit: number) => {
  const t = s.trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Math.abs(n) <= limit ? n : null;
};

/** Site fields → errors per field (empty when valid) and the parsed coordinates. */
export function validateSite(v: SiteFormValues): {
  errors: SiteFormErrors;
  latitude: number | null;
  longitude: number | null;
} {
  const errors: SiteFormErrors = {};
  const code = v.site_code.trim();
  if (!code) errors.site_code = 'Nhập mã trạm';
  else if (code.length > MAX_SITE_CODE || !SITE_CODE_RE.test(code))
    errors.site_code =
      'Mã trạm viết HOA, bắt đầu bằng mã tỉnh 2–4 chữ, các phần nối bằng "-" (vd. HCM-TD-03), tối đa 20 ký tự';
  const name = v.site_name.trim();
  if (!name) errors.site_name = 'Nhập tên trạm';
  else if (name.length > MAX_SITE_NAME) errors.site_name = `Tên trạm tối đa ${MAX_SITE_NAME} ký tự`;
  if (v.address.trim().length > MAX_ADDRESS) errors.address = `Địa chỉ tối đa ${MAX_ADDRESS} ký tự`;
  let latitude: number | null = null;
  let longitude: number | null = null;
  const hasLat = v.latitude.trim() !== '';
  const hasLng = v.longitude.trim() !== '';
  if (hasLat !== hasLng) {
    const msg = 'Nhập cả vĩ độ và kinh độ, hoặc bỏ trống cả hai';
    errors[hasLat ? 'longitude' : 'latitude'] = msg;
  } else if (hasLat) {
    latitude = coord(v.latitude, 90);
    longitude = coord(v.longitude, 180);
    if (latitude === null) errors.latitude = 'Vĩ độ là số từ -90 đến 90';
    if (longitude === null) errors.longitude = 'Kinh độ là số từ -180 đến 180';
  }
  return { errors, latitude, longitude };
}

/** Server error codes of the two POST routes → Vietnamese. */
export function siteError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'site_code_exists':
      return 'Mã trạm đã tồn tại, hãy chọn mã khác';
    case 'operator_not_active':
      return 'Đơn vị vận hành đang bị tạm ngưng, chưa tạo được trạm';
    case 'operator_not_found':
      return 'Không tìm thấy đơn vị vận hành';
    case 'site_not_found':
      return 'Không tìm thấy trạm, danh sách đã được làm mới';
    case 'site_suspended':
      return 'Trạm đang tạm ngừng: mở lại trạm trước khi thêm trụ';
    case 'unknown_model':
      return 'Có model không có trong danh mục';
    case 'model_inactive':
      return 'Có model đã bị ẩn, hãy chọn model khác';
    case 'invalid_input':
      return 'Dữ liệu không hợp lệ, kiểm tra lại các ô đã nhập';
    case 'onboarding_unavailable':
      return 'Máy chủ chưa bật chức năng dựng trạm';
  }
  return errorMessage(err);
}

/** "120 kW · 2 súng CCS2" or "200 kW · CCS2 + GB/T" (T173). */
export { modelSpec } from '../chargePointModels/format';

/** "2× RHDC120K-D1, 1× RHDC60K-YJ-EU" */
export const modelsSummary = (models: AdminSite['models']) =>
  models.map((m) => `${m.count}× ${m.model_code}`).join(', ');

/** Tab-separated block of every new charge point (header first), for "Chép tất cả". */
export function credentialsText(site: AdminSite, cps: ProvisionedChargePoint[]): string {
  return [
    `Trạm: ${site.site_code} · ${site.site_name}`,
    ['Mã in', 'Serial', 'Model', 'OCPP URL', 'Tên đăng nhập', 'Mật khẩu'].join('\t'),
    ...cps.map((c) =>
      [c.display_code, c.serial_number, c.model_code, c.ocpp_url, c.identity, c.password].join(
        '\t',
      ),
    ),
    '',
  ].join('\n');
}

/**
 * The .txt download of every new charge point (same "label: value" lines as the one-time download
 * after activating a single charge point), one block per charge point under the station line.
 */
export const credentialsFile = (site: AdminSite, cps: ProvisionedChargePoint[]) =>
  [`Trạm: ${site.site_code} · ${site.site_name}`, '', ...cps.map(credentialText)].join('\n');

/** "HCM-TD-03-dang-nhap-tru.txt" */
export const credentialsFileName = (site: AdminSite) => `${site.site_code}-dang-nhap-tru.txt`;
