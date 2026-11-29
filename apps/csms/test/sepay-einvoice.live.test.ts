/**
 * Live test SePay eInvoice sandbox (T144, D5). CI KHÔNG chạy: `describe.skip` khi thiếu
 * `SEPAY_EINVOICE_LIVE=1` hoặc thiếu / sai biến `SEPAY_EINVOICE_*`. Không cần `DATABASE_URL`.
 *
 * Mỗi lần chạy dùng một khoá mới, nên tạo **một hoá đơn thật trên sandbox**:
 *   1. `createInvoice` (`is_draft: false`, người mua chỉ có tên) qua `callProvider` (timeout 10 s);
 *   2. tra chi tiết theo `reference_code` ngay sau đó (làm rõ: lệnh đang chờ thì chi tiết trả 404 hay
 *      trả bản ghi — D5 "Còn mở");
 *   3. gọi lại cùng khoá tới khi ra `issued` (tối đa vài lượt) rồi thêm một lượt: phải cùng `invoiceNo`.
 * Chỉ in kết quả đã che: kind, số hoá đơn, trạng thái, message cắt ngắn. Không in mật khẩu / token.
 *
 * T32 Phần 14 (D5) thêm hai ca:
 *   - tải PDF của một hoá đơn ĐÃ phát hành theo `reference_code` = `<prefix>-<khoá>`: khoá ở
 *     `SEPAY_EINVOICE_LIVE_PDF_KEY` (vd. `3`), prefix ở `SEPAY_EINVOICE_LIVE_PDF_PREFIX` (mặc định =
 *     `SEPAY_EINVOICE_REF_PREFIX`; chỉ dùng cho bước tải, để tải PM-STG-3 từ máy dev). Thiếu khoá →
 *     bỏ qua ca này. In tên file, số byte, 5 byte đầu; không in nội dung;
 *   - phát hành một hoá đơn mới với người mua là họ tên tiếng Việt có dấu, kiểm có số hoá đơn.
 */
import {
  callDownloadProvider,
  callProvider,
  EInvoiceInput,
  EInvoiceResult,
} from '../src/billing/e-invoice-provider.js';
import { splitVat, vatRateAt } from '../src/billing/e-invoice.js';
import {
  loadSepayEInvoiceConfig,
  SepayEInvoiceConfig,
} from '../src/billing/sepay-einvoice.config.js';
import {
  SepayEInvoiceProvider,
  sepayReferenceCode,
} from '../src/billing/sepay-einvoice.provider.js';

function liveConfig(): SepayEInvoiceConfig | null {
  if (process.env['SEPAY_EINVOICE_LIVE'] !== '1') return null;
  try {
    return loadSepayEInvoiceConfig();
  } catch (e) {
    // Message của loader chỉ nêu tên biến, không nêu giá trị.
    console.log(`sepay live test bỏ qua: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

const config = liveConfig();
const run = config ? describe : describe.skip;

const masked = (r: EInvoiceResult) =>
  r.kind === 'issued'
    ? { kind: r.kind, invoiceNo: r.invoiceNo }
    : { kind: r.kind, message: r.message.slice(0, 160) };

/** Tra chi tiết bằng fetch riêng (không qua adapter), chỉ trả trường không bí mật. */
async function peekDetail(cfg: SepayEInvoiceConfig, ref: string) {
  const basic = Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64');
  const tokenRes = await fetch(`${cfg.apiUrl}/v1/token`, {
    method: 'POST',
    headers: { authorization: `Basic ${basic}`, accept: 'application/json' },
  });
  const token = ((await tokenRes.json()) as { data?: { access_token?: string } }).data
    ?.access_token;
  const res = await fetch(`${cfg.apiUrl}/v1/invoices/${encodeURIComponent(ref)}`, {
    headers: { authorization: `Bearer ${token ?? ''}`, accept: 'application/json' },
  });
  const json = (await res.json().catch(() => null)) as {
    data?: { status?: unknown; invoice_number?: unknown; buyer?: { name?: unknown } };
    error?: { code?: unknown };
  } | null;
  return {
    http: res.status,
    status: json?.data?.status,
    invoice_number: json?.data?.invoice_number,
    buyer_name: json?.data?.buyer?.name,
    error_code: json?.error?.code,
  };
}

// testTimeout chung của jest.config.js là 120 s, đủ cho 6 lượt × (10 s + 5 s chờ).
run('SePay eInvoice sandbox (live)', () => {
  it('tạo + phát hành một bước, gọi lại cùng khoá → cùng invoiceNo', async () => {
    const cfg = config!;
    const provider = new SepayEInvoiceProvider(cfg);
    const now = new Date();
    const amountVnd = 10_000;
    const vatRate = vatRateAt(now);
    const input: EInvoiceInput = {
      idempotencyKey: `live${now.getTime()}`,
      description: 'Trả trước dịch vụ sạc xe điện',
      amountVnd,
      vatRate,
      vatAmountVnd: splitVat(amountVnd, vatRate),
      paidAt: now,
    };
    const ref = sepayReferenceCode(cfg.refPrefix, input.idempotencyKey);
    console.log(`sepay live: reference_code=${ref}`);

    const first = await callProvider(provider, input);
    console.log('sepay live lượt 1:', JSON.stringify(masked(first)));
    console.log('sepay live chi tiết ngay sau lượt 1:', JSON.stringify(await peekDetail(cfg, ref)));
    expect(first.kind).not.toBe('data');

    let last = first;
    for (let i = 2; last.kind !== 'issued' && i <= 6; i++) {
      await new Promise((r) => setTimeout(r, 5_000));
      last = await callProvider(provider, input);
      console.log(`sepay live lượt ${i}:`, JSON.stringify(masked(last)));
    }
    expect(last.kind).toBe('issued');

    const again = await callProvider(provider, input);
    console.log('sepay live gọi lại cùng khoá:', JSON.stringify(masked(again)));
    expect(again).toEqual(last);
  });

  const pdfKey = (process.env['SEPAY_EINVOICE_LIVE_PDF_KEY'] ?? '').trim();
  (pdfKey ? it : it.skip)(
    'T32 Phần 14: tải PDF hoá đơn đã phát hành theo reference_code',
    async () => {
      const cfg = config!;
      const refPrefix =
        (process.env['SEPAY_EINVOICE_LIVE_PDF_PREFIX'] ?? '').trim() || cfg.refPrefix;
      const provider = new SepayEInvoiceProvider({ ...cfg, refPrefix });
      console.log(`sepay live pdf: reference_code=${sepayReferenceCode(refPrefix, pdfKey)}`);
      const r = await callDownloadProvider(provider, pdfKey);
      if (r.kind !== 'file') {
        console.log('sepay live pdf:', JSON.stringify(r));
        throw new Error(`không tải được PDF: ${r.kind}`);
      }
      console.log(
        'sepay live pdf:',
        JSON.stringify({
          file_name: r.fileName ?? null,
          bytes: r.bytes.length,
          head: r.bytes.subarray(0, 5).toString('latin1'),
        }),
      );
      expect(r.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    },
    // SePay mất ~21 s mỗi lần tải; timeout tải 45 s, jest chờ 90 s.
    90_000,
  );

  it('T32 Phần 14: phát hành với người mua là họ tên tiếng Việt có dấu', async () => {
    const cfg = config!;
    const provider = new SepayEInvoiceProvider(cfg);
    const now = new Date();
    const amountVnd = 10_000;
    const vatRate = vatRateAt(now);
    const input: EInvoiceInput = {
      idempotencyKey: `live${now.getTime()}b`,
      description: 'Trả trước dịch vụ sạc xe điện',
      amountVnd,
      vatRate,
      vatAmountVnd: splitVat(amountVnd, vatRate),
      paidAt: now,
      buyerName: 'Nguyễn Văn Thử',
    };
    const ref = sepayReferenceCode(cfg.refPrefix, input.idempotencyKey);
    console.log(`sepay live người mua: reference_code=${ref}`);
    let last = await callProvider(provider, input);
    console.log('sepay live người mua lượt 1:', JSON.stringify(masked(last)));
    for (let i = 2; last.kind === 'transient' && i <= 6; i++) {
      await new Promise((r) => setTimeout(r, 5_000));
      last = await callProvider(provider, input);
      console.log(`sepay live người mua lượt ${i}:`, JSON.stringify(masked(last)));
    }
    expect(last.kind).toBe('issued');
    console.log('sepay live người mua chi tiết:', JSON.stringify(await peekDetail(cfg, ref)));
  });
});
