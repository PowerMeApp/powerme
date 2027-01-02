/**
 * "Giả lập giá" (Admin, T234) trên CSMS giả: menu, hai tab nguồn, body gửi đi, kết quả hiển thị đúng
 * số API trả (không tự tính), nút PDF gọi `window.print`, nút CSV lưu tệp.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type {
  AdminSessionItem,
  PricingTemplatesResponse,
  SimulatePricingResponse,
} from '@powerme/shared';
import { afterEach, vi } from 'vitest';
import { ADMIN, fakeCsms, renderApp, session, STAFF } from './render';

const TEMPLATES = 'GET /api/admin/v1/pricing/templates';
const SIMULATE = 'POST /api/admin/v1/pricing/simulate';
const SESSIONS = 'GET /api/admin/v1/sessions';
const SITES = 'GET /api/admin/v1/sites';

const catalog: PricingTemplatesResponse = {
  fx: { as_of: '2026-12-03', CNY: 3850, USD: 25900, EUR: 29000, note: 'Tỷ giá tham khảo' },
  templates: [
    {
      id: 'vn-dong-gia',
      name: 'VN — đồng giá trạm sạc công cộng',
      region: 'VN',
      source: 'https://example.test/vn',
      timezone: 'Asia/Ho_Chi_Minh',
      bands: [
        { label: 'Đồng giá', start: '00:00', end: '24:00', price_per_kwh_vnd: 3858, days: 'all' },
      ],
    },
    {
      id: 'eu-flat-per-minute',
      name: 'EU — đồng giá + phí theo phút',
      region: 'EU',
      source: 'https://example.test/eu',
      timezone: 'Europe/Berlin',
      per_minute_vnd: 2900,
      bands: [
        { label: 'Đồng giá', start: '00:00', end: '24:00', price_per_kwh_vnd: 20010, days: 'all' },
      ],
    },
  ],
};

const settled = (over: Partial<AdminSessionItem> = {}): AdminSessionItem => ({
  id: '41',
  transaction_no: 1041,
  charge_point_id: '3',
  serial_number: 'RHDC120K-D1-00003',
  connector_no: 1,
  id_tag: 'TAG41',
  origin: 'app_qr',
  payment_mode: 'csms_billed',
  status: 'reconciled',
  started_at: '2026-12-02T04:55:00.000Z',
  ended_at: '2026-12-02T05:05:00.000Z',
  meter_start_wh: 1000,
  meter_stop_wh: 1800,
  energy_wh: 800,
  stop_reason: null,
  delivered_offline: false,
  debit_vnd: 1600,
  driver: { id: '7', email: 'tai.xe@powerme.test' },
  site_id: '2',
  site_name: 'Trạm Quận 1',
  corrected_vnd: 0,
  idle_fee_vnd: null,
  idle_minutes: null,
  ...over,
});

/** Số cố ý "lạ" (không khớp phép nhân nào) để chắc màn hiển thị đúng số API, không tự tính. */
const sessionResult: SimulatePricingResponse = {
  source: {
    kind: 'session',
    session_id: 41,
    site_id: '2',
    start: '2026-12-02T04:55:00.000Z',
    end: '2026-12-02T05:05:00.000Z',
    energy_wh: 800,
    pricing_clock: 'cp',
  },
  results: [
    {
      tariff: { kind: 'site', id: 'site:2', name: 'Trạm Quận 1' },
      segments: [
        {
          label: 'normal',
          from: '2026-12-02T04:55:00.000Z',
          to: '2026-12-02T05:00:00.000Z',
          energy_wh: 400,
          price_per_kwh_vnd: 1000,
          amount_vnd: 401,
        },
        {
          label: 'peak',
          from: '2026-12-02T05:00:00.000Z',
          to: '2026-12-02T05:05:00.000Z',
          energy_wh: 400,
          price_per_kwh_vnd: 3000,
          amount_vnd: 1199,
        },
      ],
      energy_total_vnd: 1600,
      rounding_vnd: 0,
      time_fee_vnd: 0,
      total_vnd: 1600,
      actual_billed_vnd: 1600,
      diff_vnd: 0,
      credit_capped_vnd: 0,
    },
    {
      tariff: { kind: 'template', id: 'eu-flat-per-minute', name: 'EU — đồng giá + phí theo phút' },
      segments: [
        {
          label: 'Đồng giá',
          from: '2026-12-02T04:55:00.000Z',
          to: '2026-12-02T05:05:00.000Z',
          energy_wh: 800,
          price_per_kwh_vnd: 20010,
          amount_vnd: 16008,
        },
      ],
      energy_total_vnd: 16008,
      rounding_vnd: 0,
      time_fee_vnd: 29001,
      total_vnd: 45009,
      actual_billed_vnd: 1600,
      diff_vnd: 43409,
      credit_capped_vnd: 0,
    },
  ],
};

function setup(extra: Parameters<typeof fakeCsms>[0] = {}) {
  const seen = fakeCsms({
    [TEMPLATES]: { body: catalog },
    [SESSIONS]: {
      body: {
        items: [settled()],
        total: 1,
        page: 1,
        page_size: 50,
      },
    },
    [SITES]: { body: { items: [] } },
    [SIMULATE]: { body: sessionResult },
    ...extra,
  });
  return { seen, ...renderApp('/admin/price-simulator', session(ADMIN)) };
}

afterEach(() => vi.restoreAllMocks());

describe('T234 Giả lập giá (admin)', () => {
  it('menu "Giả lập giá" chỉ có ở Admin', async () => {
    setup();
    expect(await screen.findByRole('link', { name: 'Giả lập giá' })).toHaveAttribute(
      'href',
      '/admin/price-simulator',
    );
    fakeCsms({});
    renderApp('/operator', session(STAFF));
    await screen.findAllByRole('link', { name: 'Doanh thu' });
    expect(screen.getAllByRole('link', { name: 'Giả lập giá' })).toHaveLength(1);
  });

  it('khổ in A4 (@page) không có ở màn khác', async () => {
    fakeCsms({ [SESSIONS]: { body: { items: [], total: 0, page: 1, page_size: 50 } } });
    renderApp('/admin/sessions', session(ADMIN));
    await screen.findByRole('heading', { name: 'Phiên sạc' });
    expect(
      [...document.querySelectorAll('style')].some((el) => el.textContent?.includes('@page')),
    ).toBe(false);
  });

  it('giải thích công thức và hiển thị nguồn của đúng bảng giá mẫu được chọn', async () => {
    const { user } = setup();
    const formula = screen.getByRole('region', { name: 'Công thức và nguồn' });
    const inputs = screen.getByRole('region', { name: 'Đơn hàng mẫu' });
    expect(formula.compareDocumentPosition(inputs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const methodology = within(formula);
    const example = within(methodology.getByRole('figure'));
    expect(example.getByText('Ví dụ minh họa với hai khung giờ')).toBeInTheDocument();
    expect(example.getByText('10 kWh × 3.000 ₫/kWh = 30.000 ₫')).toBeInTheDocument();
    expect(example.getByText('20 kWh × 5.000 ₫/kWh = 100.000 ₫')).toBeInTheDocument();
    expect(example.getByText('130.000 ₫')).toBeInTheDocument();
    expect(methodology.getByText(/cộng các phần trước khi làm tròn/)).toBeInTheDocument();
    expect(methodology.queryByRole('list', { name: 'Nguồn bảng giá mẫu đã chọn' })).toBeNull();

    const template = await screen.findByRole('checkbox', {
      name: /EU — đồng giá \+ phí theo phút/,
    });
    await user.click(template);
    expect(
      methodology.getByRole('link', { name: 'EU — đồng giá + phí theo phút' }),
    ).toHaveAttribute('href', catalog.templates[1]!.source);
    await user.click(template);
    expect(methodology.queryByRole('list', { name: 'Nguồn bảng giá mẫu đã chọn' })).toBeNull();

    await user.click(methodology.getByText('Mô hình chi phí Việt Nam (tham chiếu nghiên cứu)'));
    expect(methodology.getByRole('link', { name: /Quyết định 963/ })).toHaveAttribute(
      'href',
      expect.stringContaining('963QD-BCT'),
    );
    expect(methodology.getByRole('link', { name: /Borlaug/ })).toHaveAttribute(
      'href',
      'https://doi.org/10.1016/j.adapen.2025.100257',
    );
  });

  it('phiên đã quyết toán + mẫu + trạm của phiên: gửi đúng body, hiển thị đúng số API trả', async () => {
    const { seen, user } = setup();
    // Chỉ phiên đã có khoản trừ (đã quyết toán) được liệt kê.
    const row = await screen.findByRole('row', { name: 'Phiên 41' });
    // CSMS lọc trước khi phân trang, dashboard không tự lọc lại.
    expect(seen.find((r) => r.path === '/api/admin/v1/sessions')!.search).toBe(
      '?settled=true&page=1&page_size=10',
    );
    await user.click(within(row).getByRole('button', { name: 'Chọn' }));
    expect(
      screen.getByRole('checkbox', { name: /Bảng giá thật của trạm \(Trạm Quận 1\)/ }),
    ).toBeChecked();
    await user.click(
      await screen.findByRole('checkbox', { name: /EU — đồng giá \+ phí theo phút/ }),
    );
    await user.click(screen.getByRole('button', { name: 'Giả lập' }));

    await waitFor(() => expect(seen.some((r) => r.path.endsWith('/pricing/simulate'))).toBe(true));
    expect(seen.find((r) => r.path.endsWith('/pricing/simulate'))!.body).toEqual({
      source: { session_id: 41 },
      tariffs: ['eu-flat-per-minute', { site: 2 }],
    });
    const eu = await screen.findByRole('row', { name: 'Kết quả EU — đồng giá + phí theo phút' });
    expect(eu).toHaveTextContent('16.008 ₫');
    expect(eu).toHaveTextContent('29.001 ₫');
    expect(eu).toHaveTextContent('45.009 ₫');
    expect(eu).toHaveTextContent('+43.409 ₫');
    const site = screen.getByRole('row', { name: 'Kết quả Trạm Quận 1' });
    expect(site).toHaveTextContent('1.600 ₫');
    const breakdown = screen.getByRole('region', { name: 'Phân rã Trạm Quận 1' });
    expect(within(breakdown).getByText('401 ₫')).toBeInTheDocument();
    expect(within(breakdown).getByText('1.199 ₫')).toBeInTheDocument();
    // Mã khung của bảng giá trạm hiện tiếng Việt; nhãn của bảng giá mẫu giữ nguyên.
    expect(within(breakdown).getByText('Bình thường')).toBeInTheDocument();
    expect(within(breakdown).getByText('Cao điểm')).toBeInTheDocument();
    expect(within(breakdown).queryByText('normal')).toBeNull();
    const euBreakdown = screen.getByRole('region', {
      name: 'Phân rã EU — đồng giá + phí theo phút',
    });
    expect(within(euBreakdown).getByText('Đồng giá')).toBeInTheDocument();
    expect(screen.getByText(/tính theo đồng hồ trụ/)).toBeInTheDocument();
  });

  it('T259: phiên đã được trừ ưu đãi → nói rõ số tiền; không có ưu đãi thì không hiện', async () => {
    const note = /các mức giá giả lập chưa trừ ưu đãi/;
    const pick = async (user: ReturnType<typeof setup>['user']) => {
      const row = await screen.findByRole('row', { name: 'Phiên 41' });
      await user.click(within(row).getByRole('button', { name: 'Chọn' }));
      await user.click(screen.getByRole('button', { name: 'Giả lập' }));
      await screen.findByRole('row', { name: 'Kết quả Trạm Quận 1' });
    };
    const plain = setup();
    await pick(plain.user);
    expect(screen.queryByText(note)).toBeNull();
    plain.unmount();
    const { user } = setup({
      [SIMULATE]: {
        body: {
          ...sessionResult,
          results: sessionResult.results.map((r) => ({ ...r, discounts_vnd: 6_737 })),
        },
      },
    });
    await pick(user);
    expect(screen.getByText(note)).toHaveTextContent(
      'Phiên này đã được trừ 6.737 ₫ ưu đãi; các mức giá giả lập chưa trừ ưu đãi.',
    );
  });

  it('tab "Nhập tham số": tính Wh từ công suất trụ và thời lượng qua nửa đêm', async () => {
    const { seen, user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Nhập tham số' }));
    fireEvent.change(screen.getByLabelText('Bắt đầu (giờ Việt Nam)'), {
      target: { value: '2026-12-02T22:45' },
    });
    fireEvent.change(screen.getByLabelText('Kết thúc (giờ Việt Nam)'), {
      target: { value: '2026-12-02T22:30' },
    });
    await user.type(screen.getByLabelText('Công suất trụ (kW)'), '30.5');
    await user.click(await screen.findByRole('checkbox', { name: /VN — đồng giá/ }));
    expect(screen.getByRole('button', { name: 'Giả lập' })).toBeDisabled();
    expect(screen.queryByText('Điện năng ước tính · 45,75 kWh')).toBeNull();

    fireEvent.change(screen.getByLabelText('Kết thúc (giờ Việt Nam)'), {
      target: { value: '2026-12-03T00:15' },
    });
    expect(screen.getByText('Điện năng ước tính · 45,75 kWh')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Giả lập' }));
    await waitFor(() =>
      expect(seen.find((r) => r.path.endsWith('/pricing/simulate'))?.body).toEqual({
        source: {
          profile: {
            start: '2026-12-02T22:45:00+07:00',
            end: '2026-12-03T00:15:00+07:00',
            energy_wh: 45750,
          },
        },
        tariffs: ['vn-dong-gia'],
      }),
    );
  });

  it('đổi bảng giá hoặc đổi nguồn thì xoá kết quả cũ', async () => {
    const { user } = setup();
    await user.click(
      within(await screen.findByRole('row', { name: 'Phiên 41' })).getByRole('button', {
        name: 'Chọn',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Giả lập' }));
    await screen.findByRole('row', { name: 'Kết quả Trạm Quận 1' });
    await user.click(screen.getByRole('checkbox', { name: /VN — đồng giá/ }));
    expect(screen.queryByRole('row', { name: 'Kết quả Trạm Quận 1' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Xuất PDF' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Giả lập' }));
    await screen.findByRole('row', { name: 'Kết quả Trạm Quận 1' });
    await user.click(screen.getByRole('tab', { name: 'Nhập tham số' }));
    expect(screen.queryByRole('row', { name: 'Kết quả Trạm Quận 1' })).toBeNull();
  });

  it('lỗi 409 của CSMS hiện thành câu dễ hiểu', async () => {
    const { user } = setup({
      [SIMULATE]: {
        status: 409,
        body: { error: 'tariff_not_priceable', detail: 'x', tariff: 'site:2' },
      },
    });
    await user.click(
      within(await screen.findByRole('row', { name: 'Phiên 41' })).getByRole('button', {
        name: 'Chọn',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Giả lập' }));
    expect(await screen.findByText(/Bảng giá của trạm không phủ kín/)).toBeInTheDocument();
  });

  describe('response trễ', () => {
    /** Giữ response `POST /simulate` của CSMS giả đến khi gọi `release()`. */
    function holdSimulate() {
      const inner = globalThis.fetch;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: Request) => {
          if (input.method === 'POST' && new URL(input.url).pathname.endsWith('/pricing/simulate'))
            await gate;
          return inner(input);
        }),
      );
      return release;
    }
    const twoSessions = {
      [SESSIONS]: {
        body: {
          items: [settled(), settled({ id: '43', transaction_no: 1043 })],
          total: 2,
          page: 1,
          page_size: 50,
        },
      },
    };
    const pick = async (user: ReturnType<typeof setup>['user'], id: string) =>
      user.click(
        within(await screen.findByRole('row', { name: `Phiên ${id}` })).getByRole('button', {
          name: 'Chọn',
        }),
      );
    /** Bấm "Giả lập" khi response bị giữ; chọn lại nếu có; rồi thả response và chờ request xong. */
    async function runHeld(user: ReturnType<typeof setup>['user'], change?: () => Promise<void>) {
      const release = holdSimulate();
      const button = screen.getByRole('button', { name: 'Giả lập' });
      await user.click(button);
      await waitFor(() => expect(button).toBeDisabled());
      if (change) await change();
      await act(async () => release());
      await waitFor(() => expect(button).toBeEnabled());
    }

    it('đổi sang phiên khác khi request phiên cũ còn chạy: bỏ kết quả cũ, xuất vẫn khoá', async () => {
      const { seen, user } = setup(twoSessions);
      await pick(user, '41');
      await runHeld(user, () => pick(user, '43'));
      expect(seen.filter((r) => r.path.endsWith('/pricing/simulate'))).toHaveLength(1);
      expect(screen.queryByRole('row', { name: 'Kết quả Trạm Quận 1' })).toBeNull();
      expect(screen.getByText('Chọn đơn hàng và bảng giá rồi bấm "Giả lập".')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Xuất PDF' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Xuất CSV' })).toBeDisabled();
    });

    it('lỗi 409 trễ của lựa chọn cũ không hiện dưới lựa chọn mới', async () => {
      const { user } = setup({
        ...twoSessions,
        [SIMULATE]: {
          status: 409,
          body: { error: 'tariff_not_priceable', detail: 'x', tariff: 'site:2' },
        },
      });
      await pick(user, '41');
      await runHeld(user, () => pick(user, '43'));
      expect(screen.queryByText(/Bảng giá của trạm không phủ kín/)).toBeNull();
    });

    it('không đổi gì: response trễ vẫn hiện bình thường', async () => {
      const { user } = setup(twoSessions);
      await pick(user, '41');
      await runHeld(user);
      expect(await screen.findByRole('row', { name: 'Kết quả Trạm Quận 1' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Xuất PDF' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Xuất CSV' })).toBeEnabled();
    });
  });

  it('nút PDF gọi window.print, nút CSV lưu tệp; cả hai khoá khi chưa có kết quả', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => {
      blobs.push(b);
      return 'blob:sim';
    });
    URL.revokeObjectURL = vi.fn();
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    const { user } = setup();
    expect(screen.getByRole('button', { name: 'Xuất PDF' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Xuất CSV' })).toBeDisabled();
    await user.click(
      within(await screen.findByRole('row', { name: 'Phiên 41' })).getByRole('button', {
        name: 'Chọn',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Giả lập' }));
    await screen.findByRole('row', { name: 'Kết quả Trạm Quận 1' });

    // Khổ A4 dọc chỉ khai báo khi màn này đang mở.
    const pageStyle = () =>
      [...document.querySelectorAll('style')].some((el) =>
        el.textContent?.includes('@page { size: A4 portrait; margin: 12mm 10mm; }'),
      );
    expect(pageStyle()).toBe(true);
    const chartBox = () => document.querySelector<HTMLElement>('.sim-chart-box')!;
    expect(chartBox().style.width).toBe('');

    // Xuất PDF: biểu đồ vẽ với chiều rộng cố định, đợi hai khung hình rồi mới gọi window.print.
    await user.click(screen.getByRole('button', { name: 'Xuất PDF' }));
    expect(chartBox().style.width).toBe('640px');
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(screen.getByText(/Xuất lúc/)).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(chartBox().style.width).toBe('');
    // Người dùng tự bấm Ctrl+P: beforeprint cũng cố định chiều rộng, afterprint trả lại.
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    expect(chartBox().style.width).toBe('640px');
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(chartBox().style.width).toBe('');

    await user.click(screen.getByRole('button', { name: 'Xuất CSV' }));
    await waitFor(() =>
      expect(names).toEqual([expect.stringMatching(/^gia-lap-gia_\d{12}\.csv$/)]),
    );
    // jsdom's Blob has no text(): read it like the revenue test does.
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsText(blobs[0]!);
    });
    expect(text).toContain('Trạm Quận 1,Bình thường,2026-12-02T04:55:00.000Z');
    expect(text).toContain('Trạm Quận 1,Cao điểm,2026-12-02T05:00:00.000Z');
    expect(text).toContain('EU — đồng giá + phí theo phút,16008,0,29001,45009,1600,43409');
  });
});
