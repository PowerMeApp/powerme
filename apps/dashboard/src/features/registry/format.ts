/** Device registry: field limits and error text. */
import { errorMessage, type ApiError } from '../../core/api/api';

export const MAX_MODEL = 20;

/** OCPP idTag (CiString20): printable ASCII, no space at either end — as the CSMS checks (T196). */
export const FREE_VEND_TAG = /^[\x21-\x7E](?:[\x20-\x7E]{0,18}[\x21-\x7E])?$/;

/** PUT …/free-vend-tag errors in plain Vietnamese (T196, UC-ADM-05). */
export function freeVendError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'tag_conflicts_with_card':
      return 'Mã này trùng mã một thẻ RFID đã đăng ký, chọn mã khác';
    case 'charge_point_not_onboarded':
      return 'Trụ chưa được kích hoạt hoặc đã ngừng sử dụng, chưa đặt được mã sạc miễn phí';
    case 'charge_point_not_found':
      return 'Không tìm thấy trụ này, danh sách đã được tải lại';
    case 'invalid_input':
      return 'Mã 1–20 ký tự không dấu, không có khoảng trắng ở đầu hoặc cuối';
  }
  return errorMessage(err);
}

export function registryError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'serial_already_registered':
      return 'Số seri đã có trong sổ đăng ký';
    case 'unknown_model':
      return 'Model không có trong danh mục, hãy chọn lại';
    case 'site_not_found':
      return 'Không tìm thấy trạm, hãy chọn lại';
    case 'site_suspended':
      return 'Trạm đang tạm ngừng: mở lại trạm trước khi gắn trụ vào trạm này, hoặc chọn trạm khác';
    case 'not_registered':
      return 'Trụ không còn ở trạng thái đã đăng ký';
    case 'invalid_input':
      return 'Dữ liệu không hợp lệ (số seri 3–25 ký tự chữ, số, ".", "_" hoặc "-")';
  }
  return errorMessage(err);
}
