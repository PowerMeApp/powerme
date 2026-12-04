/**
 * T233 "Giao dịch thanh toán": paging and labels. Status labels of top-ups, refunds, invoices and
 * ledger rows are the customer page's (T228); only what is new to T233 lives here.
 */
import type { PaymentStatusSource } from '@powerme/shared';
import { pageCount } from '../../ui/Pager';

export const PAYMENTS_PAGE_SIZE = 20;

/** `<Pager>` props of a page the CSMS returned (`onPage` added by the caller). */
export function serverPage(d: {
  items: unknown[];
  total: number;
  page: number;
  page_size: number;
}) {
  const first = d.items.length === 0 ? 0 : (d.page - 1) * d.page_size + 1;
  return {
    first,
    last: first === 0 ? 0 : first + d.items.length - 1,
    total: d.total,
    page: d.page,
    pages: pageCount(d.total, d.page_size),
  };
}

export const EVENT_SOURCE: Record<PaymentStatusSource, string> = {
  create: 'Tạo mới',
  ipn: 'VNPay IPN',
  querydr: 'Tra cứu VNPay',
  expire: 'Hết hạn tự động',
  admin: 'Admin',
  recheck: 'Kiểm tra lại',
  return: 'Trang trả về',
  system: 'Hệ thống',
};

export const CONFLICT_REASON = {
  extra_payment: 'Trả thêm lần nữa',
  amount_differs: 'Số tiền khác',
} as const;

export const INVOICE_FILTER = [
  ['', 'Tất cả'],
  ['none', 'Chưa có hoá đơn'],
  ['requested', 'Đang xuất'],
  ['issued', 'Đã xuất'],
  ['failed', 'Lỗi, đang thử lại'],
  ['needs_review', 'Cần xem lại'],
] as const;
