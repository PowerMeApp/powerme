/**
 * Unit test T32 Phần 14 (D5): tải PDF hoá đơn qua nhà cung cấp và họ tên tài xế làm người mua.
 *
 * - `buyerNameFor`: tên dùng được / rơi về tên cấu hình;
 * - `callDownloadProvider`: không hỗ trợ (stub), timeout riêng 45 s (EINVOICE_PDF_TIMEOUT_MS), adapter ném, chuẩn hoá bytes PDF;
 * - `SepayEInvoiceProvider.downloadPdf`: đúng URL theo `reference_code`, giải base64, 401 → xin
 *   token mới một lần, 404 / lỗi / không phải PDF / quá 5 MB, không lộ mật khẩu / token;
 * - body tạo hoá đơn: `buyer.name` = họ tên tài xế khi có.
 *
 * Fetch giả, không gọi mạng.
 */
import {
  callDownloadProvider,
  callProvider,
  EINVOICE_PDF_MAX_BYTES,
  EINVOICE_PDF_TIMEOUT_MS,
  EINVOICE_PROVIDER_TIMEOUT_MS,
  EInvoiceInput,
  EInvoiceProviderAdapter,
  StubEInvoiceProvider,
} from './e-invoice-provider.js';
import { buyerNameFor } from './e-invoice.js';
import type { SepayEInvoiceConfig } from './sepay-einvoice.config.js';
import { buildCreateInvoiceBody, SepayEInvoiceProvider } from './sepay-einvoice.provider.js';

const PASSWORD = 'PW-SECRET-zz9';
const TOKEN = 'TK-SECRET-pdf7';
const CONFIG: SepayEInvoiceConfig = {
  apiUrl: 'https://einvoice-api-sandbox.sepay.vn',
  username: 'user-1',
  password: PASSWORD,
  providerAccountId: 'acc-uuid',
  templateCode: '1',
  invoiceSeries: 'C26TSE',
  refPrefix: 'PM-T',
  itemCode: 'TOPUP',
  unit: 'Lần',
  buyerName: 'Khách hàng cá nhân',
};
const INPUT: EInvoiceInput = {
  idempotencyKey: '42',
  description: 'Trả trước dịch vụ sạc xe điện',
  amountVnd: 100_000,
  vatRate: 8,
  vatAmountVnd: 7_407,
  paidAt: new Date('2026-11-20T08:00:00+07:00'),
};
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('nội dung giả\n%%EOF')]);
const signal = () => new AbortController().signal;

type Reply = { status: number; json?: unknown; text?: string } | Error;

/** Fetch giả: ghi URL đầy đủ + header; `onApi` trả lời mọi request khác `/v1/token`. */
function harness(onApi: (n: number) => Reply, token: () => Reply = () => tokenOk) {
  const calls: { method: string; url: string; auth: string }[] = [];
  const logs: string[] = [];
  let apiCalls = 0;
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new Error(`aborted Bearer ${TOKEN}`);
    const u = new URL(String(url));
    const headers = new Headers(init?.headers);
    calls.push({
      method: init?.method ?? 'GET',
      url: `${u.pathname}${u.search}`,
      auth: headers.get('authorization') ?? '',
    });
    const r = u.pathname === '/v1/token' ? token() : onApi(++apiCalls);
    if (r instanceof Error) throw r;
    return new Response(r.text ?? JSON.stringify(r.json), { status: r.status });
  }) as typeof fetch;
  const provider = new SepayEInvoiceProvider(CONFIG, {
    fetch: fetchFn,
    logger: {
      warn: (m: unknown) => void logs.push(String(m)),
      error: (m: unknown) => void logs.push(String(m)),
    },
  });
  return { provider, calls, logs, paths: () => calls.map((c) => `${c.method} ${c.url}`) };
}
const tokenOk: Reply = {
  status: 200,
  json: { success: true, data: { access_token: TOKEN, token_type: 'Bearer', expires_in: 86_400 } },
};
const file = (content: string, name = 'invoice_PM-T-42.pdf'): Reply => ({
  status: 200,
  json: { success: true, data: { file_type: 'pdf', file_name: name, content } },
});
const err = (status: number, code?: string): Reply => ({
  status,
  json: { success: false, error: { code, message: 'lỗi' } },
});

describe('buyerNameFor — họ tên tài xế làm người mua (T32 Phần 14)', () => {
  it('tên thường / có dấu → trim, giữ nguyên dấu', () => {
    expect(buyerNameFor('  Nguyễn Văn Thử  ')).toEqual({ name: 'Nguyễn Văn Thử' });
    expect(buyerNameFor('Trần Thị Ánh Hồng')).toEqual({ name: 'Trần Thị Ánh Hồng' });
  });

  it('rỗng / chỉ khoảng trắng / null → empty', () => {
    for (const raw of ['', '   \t ', null, undefined])
      expect(buyerNameFor(raw)).toEqual({ fallback: 'empty' });
  });

  it('quá 100 ký tự (đếm code point) → too_long, không cắt; đúng 100 ký tự có dấu vẫn nhận', () => {
    expect(buyerNameFor('ữ'.repeat(100))).toEqual({ name: 'ữ'.repeat(100) });
    expect(buyerNameFor('a'.repeat(101))).toEqual({ fallback: 'too_long' });
  });

  it('có ký tự điều khiển → control', () => {
    expect(buyerNameFor('Nguyễn\nVăn')).toEqual({ fallback: 'control' });
    expect(buyerNameFor('A\u0000B')).toEqual({ fallback: 'control' });
  });
});

describe('body tạo hoá đơn SePay — người mua', () => {
  const body = (input: EInvoiceInput) =>
    buildCreateInvoiceBody(input, CONFIG, 'PM-T-42', Date.parse('2026-11-25T07:00:00Z'));

  it('có buyerName → buyer.name = tên (tiếng Việt giữ nguyên)', () => {
    expect(body({ ...INPUT, buyerName: 'Nguyễn Văn Thử' })['buyer']).toEqual({
      type: 'personal',
      name: 'Nguyễn Văn Thử',
    });
  });

  it('không có / rỗng / chỉ khoảng trắng → tên cấu hình', () => {
    for (const buyerName of [undefined, '', '   '])
      expect(body({ ...INPUT, buyerName })['buyer']).toEqual({
        type: 'personal',
        name: 'Khách hàng cá nhân',
      });
  });
});

describe('callDownloadProvider — bọc tải PDF', () => {
  const adapter = (downloadPdf?: EInvoiceProviderAdapter['downloadPdf']) =>
    ({
      createInvoice: jest.fn(),
      adjustInvoice: jest.fn(),
      downloadPdf,
    }) as EInvoiceProviderAdapter;

  it('adapter không có downloadPdf (stub) → unsupported', async () => {
    const stub = new StubEInvoiceProvider({ mode: 'success', delayMs: 0 });
    expect('downloadPdf' in stub).toBe(false);
    await expect(callDownloadProvider(stub, '42')).resolves.toEqual({ kind: 'unsupported' });
  });

  it('file PDF hợp lệ → giữ bytes', async () => {
    const r = await callDownloadProvider(
      adapter(async () => ({ kind: 'file', bytes: PDF })),
      '42',
    );
    expect(r).toEqual({ kind: 'file', bytes: PDF });
  });

  it('bytes không bắt đầu bằng %PDF- / quá 5 MB / không phải Buffer → data', async () => {
    const big = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(EINVOICE_PDF_MAX_BYTES)]);
    for (const bytes of [Buffer.from('<html>'), big, 'x' as unknown as Buffer])
      await expect(
        callDownloadProvider(
          adapter(async () => ({ kind: 'file', bytes })),
          '42',
        ),
      ).resolves.toMatchObject({ kind: 'data' });
  });

  it('adapter ném → transient; treo → transient provider_timeout', async () => {
    await expect(
      callDownloadProvider(
        adapter(async () => {
          throw new Error('boom');
        }),
        '42',
      ),
    ).resolves.toEqual({ kind: 'transient', message: 'boom' });
    await expect(
      callDownloadProvider(
        adapter(() => new Promise(() => undefined)),
        '42',
        undefined,
        20,
      ),
    ).resolves.toEqual({ kind: 'transient', message: 'provider_timeout' });
  });
});

describe('timeout riêng cho tải PDF (SePay đo ~21 s mỗi lần)', () => {
  afterEach(() => jest.useRealTimers());
  const hanging = {
    createInvoice: () => new Promise(() => undefined),
    adjustInvoice: jest.fn(),
    downloadPdf: () => new Promise(() => undefined),
  } as unknown as EInvoiceProviderAdapter;
  const settled = async <T>(p: Promise<T>) => {
    let done: T | 'pending' = 'pending';
    void p.then((v) => (done = v));
    await Promise.resolve();
    await Promise.resolve();
    return () => done;
  };

  it('hằng số: tải PDF 45 s, createInvoice vẫn 10 s', () => {
    expect(EINVOICE_PDF_TIMEOUT_MS).toBe(45_000);
    expect(EINVOICE_PROVIDER_TIMEOUT_MS).toBe(10_000);
  });

  it('callDownloadProvider mặc định chờ tới 45 s: còn chờ ở 25 s, provider_timeout sau 45 s', async () => {
    jest.useFakeTimers();
    const state = await settled(callDownloadProvider(hanging, '42'));
    await jest.advanceTimersByTimeAsync(25_000);
    expect(state()).toBe('pending');
    await jest.advanceTimersByTimeAsync(20_000);
    expect(state()).toEqual({ kind: 'transient', message: 'provider_timeout' });
  });

  it('callProvider (createInvoice) vẫn hết giờ ở 10 s', async () => {
    jest.useFakeTimers();
    const state = await settled(callProvider(hanging, INPUT));
    await jest.advanceTimersByTimeAsync(10_000);
    expect(state()).toEqual({ kind: 'transient', message: 'provider_timeout' });
  });

  it('signal huỷ (client đóng kết nối) → dừng ngay, không chờ hết 45 s', async () => {
    jest.useFakeTimers();
    let seen: AbortSignal | undefined;
    const adapter = {
      ...hanging,
      downloadPdf: (_k: string, s: AbortSignal) =>
        new Promise((_r, reject) => {
          seen = s;
          s.addEventListener('abort', () => reject(new Error('sepay_aborted')));
        }),
    } as unknown as EInvoiceProviderAdapter;
    const ctrl = new AbortController();
    const state = await settled(callDownloadProvider(adapter, '42', ctrl.signal));
    ctrl.abort();
    await jest.advanceTimersByTimeAsync(0);
    expect(seen?.aborted).toBe(true);
    expect(state()).toEqual({ kind: 'transient', message: 'sepay_aborted' });
  });
});

describe('SepayEInvoiceProvider.downloadPdf', () => {
  it('đúng URL theo reference_code (<prefix>-<khoá>), Bearer, base64 → bytes', async () => {
    const h = harness(() => file(PDF.toString('base64')));
    const r = await h.provider.downloadPdf('42', signal());
    expect(r).toEqual({ kind: 'file', bytes: PDF, fileName: 'invoice_PM-T-42.pdf' });
    expect(h.paths()).toEqual(['POST /v1/token', 'GET /v1/invoices/PM-T-42/download?type=pdf']);
    expect(h.calls[1]!.auth).toBe(`Bearer ${TOKEN}`);
  });

  it('base64 có xuống dòng vẫn giải được', async () => {
    const b64 = PDF.toString('base64').replace(/(.{8})/g, '$1\n');
    const h = harness(() => file(b64));
    await expect(h.provider.downloadPdf('42', signal())).resolves.toMatchObject({
      kind: 'file',
      bytes: PDF,
    });
  });

  it('nội dung không phải PDF → data', async () => {
    const h = harness(() => file(Buffer.from('<html>login</html>').toString('base64')));
    await expect(h.provider.downloadPdf('42', signal())).resolves.toMatchObject({ kind: 'data' });
  });

  it('base64 sai dạng → data', async () => {
    const h = harness(() => file('###không-phải-base64###'));
    await expect(h.provider.downloadPdf('42', signal())).resolves.toMatchObject({ kind: 'data' });
  });

  it('quá 5 MB → data, không giải mã', async () => {
    const spy = jest.spyOn(Buffer, 'from');
    const h = harness(() => file('A'.repeat(Math.ceil((EINVOICE_PDF_MAX_BYTES + 3) / 3) * 4)));
    spy.mockClear();
    await expect(h.provider.downloadPdf('42', signal())).resolves.toMatchObject({
      kind: 'data',
      message: 'sepay_pdf_too_large',
    });
    expect(spy.mock.calls.some((c) => (c as unknown[])[1] === 'base64')).toBe(false);
    spy.mockRestore();
  });

  it('thiếu data.content / JSON hỏng → transient sepay_malformed_response', async () => {
    for (const reply of [
      { status: 200, json: { success: true, data: { file_name: 'x.pdf' } } },
      { status: 200, text: '{hỏng' },
    ] as Reply[]) {
      const h = harness(() => reply);
      await expect(h.provider.downloadPdf('42', signal())).resolves.toEqual({
        kind: 'transient',
        message: 'sepay_malformed_response',
      });
    }
  });

  it('404 → data sepay_pdf_not_found; 500 → transient; 400 → data', async () => {
    await expect(harness(() => err(404)).provider.downloadPdf('42', signal())).resolves.toEqual({
      kind: 'data',
      message: 'sepay_pdf_not_found',
    });
    await expect(
      harness(() => err(500)).provider.downloadPdf('42', signal()),
    ).resolves.toMatchObject({ kind: 'transient' });
    await expect(
      harness(() => err(400, 'VALIDATION_ERROR')).provider.downloadPdf('42', signal()),
    ).resolves.toMatchObject({ kind: 'data' });
  });

  it('401 → xin token mới đúng một lần rồi tải được', async () => {
    const h = harness((n) => (n === 1 ? err(401, 'TOKEN_EXPIRED') : file(PDF.toString('base64'))));
    await expect(h.provider.downloadPdf('42', signal())).resolves.toMatchObject({ kind: 'file' });
    expect(h.paths()).toEqual([
      'POST /v1/token',
      'GET /v1/invoices/PM-T-42/download?type=pdf',
      'POST /v1/token',
      'GET /v1/invoices/PM-T-42/download?type=pdf',
    ]);
  });

  it('401 cả sau token mới → transient sepay_unauthorized, log bước download', async () => {
    const h = harness(() => err(401));
    await expect(h.provider.downloadPdf('42', signal())).resolves.toEqual({
      kind: 'transient',
      message: 'sepay_unauthorized',
    });
    expect(h.paths().filter((p) => p === 'POST /v1/token')).toHaveLength(2);
    expect(h.logs.join('\n')).toContain('"step":"download"');
  });

  it('signal đã huỷ → transient sepay_aborted; lỗi mạng → transient sepay_network', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(harness(() => file('x')).provider.downloadPdf('42', ctrl.signal)).resolves.toEqual(
      { kind: 'transient', message: 'sepay_aborted' },
    );
    await expect(
      harness(() => new Error('ECONNRESET')).provider.downloadPdf('42', signal()),
    ).resolves.toEqual({ kind: 'transient', message: 'sepay_network' });
  });

  it('timeout qua callDownloadProvider → transient provider_timeout', async () => {
    const fetchFn = ((_u: unknown, init?: RequestInit) =>
      new Promise((_r, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
      )) as typeof fetch;
    const provider = new SepayEInvoiceProvider(CONFIG, { fetch: fetchFn });
    await expect(callDownloadProvider(provider, '42', undefined, 20)).resolves.toEqual({
      kind: 'transient',
      message: 'provider_timeout',
    });
  });

  it('message / log không chứa mật khẩu, token, header', async () => {
    const replies: Reply[] = [
      err(401),
      new Error(`fetch failed Bearer ${TOKEN} ${PASSWORD}`),
      { status: 200, text: `{${TOKEN}` },
      err(500, 'X'),
    ];
    for (const reply of replies) {
      const h = harness(() => reply);
      const r = await h.provider.downloadPdf('42', signal());
      const text = JSON.stringify(r) + h.logs.join('\n');
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toMatch(/Basic |Bearer /);
    }
  });
});
