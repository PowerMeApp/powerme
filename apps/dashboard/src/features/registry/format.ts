/** Device registry: field limits and error text. */
import { errorMessage, type ApiError } from '../../core/api/api';

export const MAX_MODEL = 20;

export function registryError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'serial_already_registered':
      return 'Số seri đã có trong sổ đăng ký';
    case 'unknown_model':
      return 'Model không có trong danh mục, hãy chọn lại';
    case 'site_not_found':
      return 'Không tìm thấy trạm, hãy chọn lại';
    case 'not_registered':
      return 'Trụ không còn ở trạng thái đã đăng ký';
    case 'invalid_input':
      return 'Dữ liệu không hợp lệ (số seri 3–25 ký tự chữ, số, ".", "_" hoặc "-")';
  }
  return errorMessage(err);
}
