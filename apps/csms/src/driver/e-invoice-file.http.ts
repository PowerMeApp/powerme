/**
 * T32 Phần 14 — `GET /api/driver/v1/billing/e-invoices/file?t=…`: tài xế mở PDF hoá đơn bằng trình
 * duyệt ngoài (decisions D5, `docs/api/driver-api.openapi.yaml`).
 *
 * KHÔNG dùng JWT: `driver.http.ts` gọi route này TRƯỚC `authenticateDriver` (cùng kiểu navigation
 * SDK). Lớp bảo vệ: token HMAC sống 5 phút do `POST …/top-ups/{id}/invoice-link` phát
 * (`billing/e-invoice-link.ts`), rồi `EInvoiceService.downloadForDriver` kiểm lại trong DB rằng hoá
 * đơn vẫn thuộc tài xế và vẫn `issued`. Mỗi lần mở đều tải lại từ nhà cung cấp, không lưu PDF.
 *
 * Lỗi trả `text/plain` (một câu tiếng Việt + mã lỗi ở dòng hai), vì người đọc là tài xế trên trình
 * duyệt, không phải app. Không ghi token / URL có token vào log.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyInvoiceLink } from '../billing/e-invoice-link.js';
import type { EInvoiceService } from '../billing/e-invoice.service.js';

export const INVOICE_FILE_PATH = '/api/driver/v1/billing/e-invoices/file';

const ERRORS = {
  invalid_invoice_link: [401, 'Link xem hoá đơn không hợp lệ.'],
  invoice_link_expired: [
    410,
    'Link xem hoá đơn đã hết hạn. Quay lại ứng dụng và bấm Xem hoá đơn lần nữa.',
  ],
  not_found: [404, 'Không tìm thấy hoá đơn.'],
  invoice_file_unavailable: [404, 'Hoá đơn này chưa xem được dưới dạng file.'],
  method_not_allowed: [405, 'Chỉ mở link này bằng trình duyệt.'],
  provider_error: [502, 'Chưa tải được hoá đơn từ nhà cung cấp, thử lại sau.'],
  invoice_unavailable: [503, 'Chưa xem được hoá đơn lúc này, thử lại sau.'],
} as const satisfies Record<string, readonly [number, string]>;

type InvoiceFileError = keyof typeof ERRORS;

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export function isInvoiceFilePath(path: string): boolean {
  return path === INVOICE_FILE_PATH;
}

function sendError(res: ServerResponse, code: InvoiceFileError): void {
  const [status, message] = ERRORS[code];
  const body = `${message}\n${code}\n`;
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/** `invoice_no` chỉ giữ chữ, số, "-" cho tên file trong `Content-Disposition`. */
function fileName(invoiceNo: string): string {
  return `hoa-don-${invoiceNo.replace(/[^A-Za-z0-9-]/g, '') || 'powerme'}.pdf`;
}

export interface InvoiceFileDeps {
  /** Không có (server dựng không kèm billing) → 503. */
  eInvoices?: EInvoiceService;
  /** Khoá ký link (dẫn xuất từ khoá JWT); không có → 503. */
  linkKey?: Buffer;
  now?: () => number;
}

export async function handleInvoiceFile(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: InvoiceFileDeps,
  signal: AbortSignal,
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendError(res, 'method_not_allowed');
  }
  const q = url.searchParams;
  const keys = [...q.keys()];
  const token = q.get('t');
  if (keys.length !== 1 || keys[0] !== 't' || token === null)
    return sendError(res, 'invalid_invoice_link');
  const { eInvoices, linkKey } = deps;
  if (!eInvoices || !linkKey) return sendError(res, 'invoice_unavailable');
  const check = verifyInvoiceLink(linkKey, token, (deps.now ?? Date.now)());
  if (!check.ok)
    return sendError(
      res,
      check.reason === 'expired' ? 'invoice_link_expired' : 'invalid_invoice_link',
    );
  const result = await eInvoices.downloadForDriver(Number(check.inv), Number(check.drv), signal);
  if (res.destroyed) return;
  switch (result.kind) {
    case 'file':
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${fileName(result.invoiceNo)}"`,
        'Content-Length': result.bytes.length,
      });
      res.end(result.bytes);
      return;
    case 'not_found':
      return sendError(res, 'not_found');
    case 'unsupported':
      return sendError(res, 'invoice_file_unavailable');
    case 'transient':
    case 'data':
      return sendError(res, 'provider_error');
  }
}

/**
 * Gốc URL công khai cho link (T32 Phần 14). Repo chưa có biến URL công khai chung, nên dựng từ
 * request: `Host` (Caddy giữ nguyên, chỉ nhận đúng `{$DOMAIN}`) + giao thức từ `X-Forwarded-Proto`
 * khi `DRIVER_API_TRUST_PROXY=true` (Caddy tự đặt), còn lại `http`. `null` khi `Host` sai dạng.
 */
export function invoicePublicOrigin(
  req: Pick<IncomingMessage, 'headers'>,
  trustProxy: boolean,
): string | null {
  const host = req.headers.host;
  if (
    typeof host !== 'string' ||
    !/^(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/.test(host)
  )
    return null;
  let proto = 'http';
  if (trustProxy) {
    const xfp = req.headers['x-forwarded-proto'];
    const last = (Array.isArray(xfp) ? xfp.join(',') : xfp)?.split(',').pop()?.trim().toLowerCase();
    if (last === 'https' || last === 'http') proto = last;
  }
  return `${proto}://${host}`;
}
