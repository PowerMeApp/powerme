import { AuthError } from '../users/auth.js';

/**
 * Sắp xếp danh sách: `?sort=<cột>&order=asc|desc` (thiếu `order` = `asc`). Mỗi route khai báo danh
 * sách cột được phép kèm biểu thức SQL; tên cột trong query chỉ dùng để tra bảng đó, không bao giờ
 * ghép vào SQL. Cột lạ, `order` không kèm `sort`, tham số lặp → 400 `invalid_input`.
 *
 * T236: không khai báo cột mà API trả bản che (họ tên, email, SĐT, idTag của tài xế): thứ tự sắp xếp
 * sẽ làm lộ giá trị thật.
 */
export type SortColumns = Readonly<Record<string, string>>;

export interface TakenSort {
  /** Query còn lại, để bộ kiểm tham số của route dùng như cũ. */
  rest: URLSearchParams;
  /** `<biểu thức> ASC|DESC NULLS LAST`; null = thứ tự mặc định của route. */
  sort: string | null;
}

export function takeSort(query: URLSearchParams, columns: SortColumns): TakenSort {
  const sorts = query.getAll('sort');
  const orders = query.getAll('order');
  if (sorts.length === 0 && orders.length === 0) return { rest: query, sort: null };
  const [key] = sorts;
  const order = orders[0] ?? 'asc';
  if (
    key === undefined ||
    sorts.length > 1 ||
    orders.length > 1 ||
    !Object.hasOwn(columns, key) ||
    (order !== 'asc' && order !== 'desc')
  )
    throw new AuthError(400, 'invalid_input');
  const rest = new URLSearchParams(query);
  rest.delete('sort');
  rest.delete('order');
  return { rest, sort: `${columns[key]} ${order === 'asc' ? 'ASC' : 'DESC'} NULLS LAST` };
}

/** Nội dung ORDER BY: cột được chọn trước, rồi thứ tự mặc định để trang không nhảy dòng khi bằng nhau. */
export const orderBy = (sort: string | null, fallback: string) =>
  sort ? `${sort},${fallback}` : fallback;
