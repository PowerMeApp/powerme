/** "Model trụ" (T173, admin) and the shared catalog import, against a fake CSMS. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { AdminChargePointModel, ImportResult } from '@powerme/shared';
import { ADMIN, fakeCsms, renderApp, session, STAFF } from './render';

const LIST = 'GET /api/admin/v1/charge-point-models';
const POST = 'POST /api/admin/v1/charge-point-models';
const IMPORT = 'POST /api/admin/v1/charge-point-models/import';
const PAGE = '/admin/charge-point-models';

const model = (over: Partial<AdminChargePointModel> = {}): AdminChargePointModel => ({
  id: '1',
  code: 'RHDC120K-D1',
  vendor: 'Ruihua',
  series: 'D1',
  display_prefix: 'D1',
  rated_power_kw: 120,
  min_voltage_v: 150,
  max_voltage_v: 1000,
  connectors: [
    { no: 1, type: 'ccs2', max_current_a: 200 },
    { no: 2, type: 'ccs2', max_current_a: 200 },
  ],
  connector_type: 'ccs2',
  connector_count: 2,
  max_current_a: 200,
  specs: {},
  is_active: true,
  in_use: 3,
  updated_at: '2026-12-01T03:00:00.000Z',
  ...over,
});
const EUG = model({
  id: '9',
  code: 'RHDC200K-YJ-EUG',
  series: 'YJ-EU',
  display_prefix: 'YJ',
  rated_power_kw: 200,
  min_voltage_v: 200,
  connectors: [
    { no: 1, type: 'ccs2', max_current_a: 200 },
    { no: 2, type: 'gbt', max_current_a: 250 },
  ],
  max_current_a: 250,
  specs: { 'Cấp bảo vệ': 'IP55' },
  is_active: false,
  in_use: 0,
});
const list = (...items: AdminChargePointModel[]) => ({ status: 200, body: { items } });

/** The message linked to an input (aria-describedby, after any hint). */
const errorUnder = (input: HTMLElement) =>
  document.getElementById((input.getAttribute('aria-describedby') ?? '').split(' ').at(-1) ?? '');

describe('Model trụ', () => {
  it('lists each model with its guns, extras, use and hidden state; sits in the "Trạm & trụ" group', async () => {
    fakeCsms({ [LIST]: list(model(), EUG) });
    renderApp(PAGE, session(ADMIN));
    const d1 = within(await screen.findByRole('row', { name: 'Model RHDC120K-D1' }));
    // T246: the guns are on the model page ("Súng" tab), not in the list.
    expect(screen.queryByRole('columnheader', { name: 'Súng' })).toBeNull();
    expect(d1.queryByText('CCS2 200 A + CCS2 200 A')).toBeNull();
    expect(d1.getByText('Ruihua · D1 · mã in PM-D1')).toBeInTheDocument();
    expect(d1.getByText('3')).toBeInTheDocument();
    const eug = within(screen.getByRole('row', { name: 'Model RHDC200K-YJ-EUG' }));
    expect(eug.getByText('Cấp bảo vệ: IP55')).toBeInTheDocument();
    expect(eug.getByText('Đã ẩn')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Model trụ' })).toHaveAttribute('href', PAGE);
    expect(screen.getByRole('link', { name: 'Trụ sạc' })).toHaveAttribute(
      'href',
      '/admin/charge-points',
    );
  });

  it('adds a two-gun model (CCS2 + GB/T) with extras', async () => {
    const seen = fakeCsms({ [LIST]: list(model()), [POST]: { status: 201, body: EUG } });
    const { user } = renderApp(PAGE, session(ADMIN));
    await screen.findByRole('row', { name: 'Model RHDC120K-D1' });
    await user.click(screen.getByRole('button', { name: 'Thêm model' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Thêm model trụ' }));
    await user.type(dialog.getByLabelText('Mã model'), 'RHDC200K-YJ-EUG');
    await user.type(dialog.getByLabelText('Dòng máy'), 'YJ-EU');
    await user.type(dialog.getByLabelText('Tiền tố mã in'), 'YJ');
    await user.type(dialog.getByLabelText('Công suất (kW)'), '200');
    await user.type(dialog.getByLabelText('Điện áp thấp nhất (V)'), '200');
    await user.type(dialog.getByLabelText('Điện áp cao nhất (V)'), '1000');
    await user.type(dialog.getByLabelText('Súng A: dòng tối đa (A)'), '200');
    await user.click(dialog.getByRole('button', { name: 'Thêm súng' }));
    await user.selectOptions(dialog.getByLabelText('Súng B: loại đầu nối'), 'gbt');
    await user.type(dialog.getByLabelText('Súng B: dòng tối đa (A)'), '250');
    await user.type(dialog.getByLabelText('Thông số thêm (tuỳ chọn)'), 'Cấp bảo vệ: IP55');
    await user.click(dialog.getByRole('button', { name: 'Thêm' }));
    expect(await screen.findByText('Đã thêm model RHDC200K-YJ-EUG')).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      code: 'RHDC200K-YJ-EUG',
      vendor: 'Ruihua',
      series: 'YJ-EU',
      display_prefix: 'YJ',
      rated_power_kw: 200,
      min_voltage_v: 200,
      max_voltage_v: 1000,
      connectors: [
        { type: 'ccs2', max_current_a: 200 },
        { type: 'gbt', max_current_a: 250 },
      ],
      specs: { 'Cấp bảo vệ': 'IP55' },
      is_active: true,
    });
  });

  it('checks the form before sending: lower-case prefix, voltages the wrong way round', async () => {
    const seen = fakeCsms({ [LIST]: list(model()) });
    const { user } = renderApp(PAGE, session(ADMIN));
    await screen.findByRole('row', { name: 'Model RHDC120K-D1' });
    await user.click(screen.getByRole('button', { name: 'Thêm model' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Thêm model trụ' }));
    await user.type(dialog.getByLabelText('Tiền tố mã in'), 'yj');
    await user.type(dialog.getByLabelText('Điện áp thấp nhất (V)'), '1000');
    await user.type(dialog.getByLabelText('Điện áp cao nhất (V)'), '200');
    await user.click(dialog.getByRole('button', { name: 'Thêm' }));
    await waitFor(() =>
      expect(errorUnder(dialog.getByLabelText('Tiền tố mã in'))).toHaveTextContent(
        'Tiền tố 1–6 ký tự viết HOA hoặc số',
      ),
    );
    expect(errorUnder(dialog.getByLabelText('Điện áp cao nhất (V)'))).toHaveTextContent(
      'Điện áp cao nhất phải lớn hơn thấp nhất',
    );
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
  });

  it('a model in use: specs fields are read-only; hiding sends only is_active', async () => {
    const seen = fakeCsms({
      [LIST]: list(model()),
      'PATCH /api/admin/v1/charge-point-models/1': {
        status: 200,
        body: model({ is_active: false }),
      },
    });
    const { user } = renderApp(PAGE, session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Model RHDC120K-D1' }));
    await user.click(row.getByRole('button', { name: 'Sửa' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Sửa model RHDC120K-D1' }));
    expect(dialog.getByText(/3 trụ đang dùng model này/)).toBeInTheDocument();
    expect(dialog.getByLabelText('Công suất (kW)')).toHaveAttribute('readonly');
    expect(dialog.getByLabelText('Súng A: loại đầu nối')).toBeDisabled();
    expect(dialog.queryByRole('button', { name: 'Thêm súng' })).toBeNull();
    await user.click(dialog.getByLabelText('Hiện khi đăng ký trụ'));
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Đã cập nhật model RHDC120K-D1')).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'PATCH')!.body).toEqual({ is_active: false });
  });

  it('operator staff cannot open the screen', async () => {
    fakeCsms({ [LIST]: list(model()) });
    renderApp(PAGE, session(STAFF));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Model trụ' })).toBeNull());
  });
});

/** The single drop area of the import dialog: focus it and paste copied Excel cells. */
async function pasteInto(
  user: ReturnType<typeof renderApp>['user'],
  dialog: ReturnType<typeof within>,
  text: string,
) {
  const zone = dialog.getByRole('button', { name: /Kéo thả file \.xlsx hoặc \.csv vào đây/ });
  act(() => zone.focus());
  await user.paste(text);
}

describe('Nhập model trụ từ file', () => {
  const HEAD =
    'code\tvendor\tseries\tdisplay_prefix\trated_power_kw\tmin_voltage_v\tmax_voltage_v\tgun1_type\tgun1_max_a';
  const L7 = 'RHAC7K-L7-EU\tRuihua\tL7-EU\tL7\t7\t200\t250\tType 2\t32';
  const result = (over: Partial<ImportResult>): ImportResult => ({
    dry_run: true,
    rows: [],
    created: 0,
    updated: 0,
    unchanged: 0,
    ...over,
  });

  it('paste → dry run preview; a bad row keeps Lưu off; a clean paste saves once', async () => {
    const routes: Parameters<typeof fakeCsms>[0] = {
      [LIST]: list(model()),
      [IMPORT]: {
        status: 200,
        body: result({
          rows: [
            { row: 1, key: 'RHAC7K-L7-EU', action: 'create', errors: [] },
            {
              row: 2,
              key: 'X',
              action: null,
              errors: ['Mã model 2–20 ký tự chữ, số, ".", "_" hoặc "-"'],
            },
          ],
          created: 1,
        }),
      },
    };
    const seen = fakeCsms(routes);
    const { user } = renderApp(PAGE, session(ADMIN));
    await screen.findByRole('row', { name: 'Model RHDC120K-D1' });
    await user.click(screen.getByRole('button', { name: 'Nhập từ file' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Nhập model trụ từ file' }));
    await pasteInto(user, dialog, `${HEAD}\n${L7}\nX\tRuihua\tD1\tD1\t60\t150\t1000\tCCS2\t200`);

    expect(await dialog.findByText('Thêm mới')).toBeInTheDocument();
    expect(dialog.getByText(/Mã model 2–20 ký tự/)).toBeInTheDocument();
    expect(dialog.getByText('1 dòng lỗi')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Lưu' })).toBeDisabled();
    expect(dialog.getByText('Đang dùng: Dữ liệu đã dán')).toBeInTheDocument();
    const dry = seen.find((r) => r.path.endsWith('/import'))!;
    expect(dry.search).toBe('?dry_run=1');
    expect(dry.body).toEqual({
      rows: [
        {
          code: 'RHAC7K-L7-EU',
          vendor: 'Ruihua',
          series: 'L7-EU',
          display_prefix: 'L7',
          rated_power_kw: 7,
          min_voltage_v: 200,
          max_voltage_v: 250,
          connectors: [{ type: 'type2', max_current_a: 32 }],
        },
        expect.objectContaining({ code: 'X' }),
      ],
    });

    // Fix the file: only the good row.
    routes[IMPORT] = {
      status: 200,
      body: result({
        rows: [{ row: 1, key: 'RHAC7K-L7-EU', action: 'create', errors: [] }],
        created: 1,
      }),
    };
    await pasteInto(user, dialog, `${HEAD}\n${L7}`);
    await user.click(await dialog.findByRole('button', { name: 'Lưu 1 dòng' }));
    expect(
      await screen.findByText('Đã nhập: 1 thêm mới, 0 cập nhật, 0 không đổi'),
    ).toBeInTheDocument();
    const saves = seen.filter((r) => r.path.endsWith('/import') && r.search === '');
    expect(saves).toHaveLength(1);
  });

  it('a missing required column is reported before calling the CSMS', async () => {
    const seen = fakeCsms({ [LIST]: list(model()) });
    const { user } = renderApp(PAGE, session(ADMIN));
    await screen.findByRole('row', { name: 'Model RHDC120K-D1' });
    await user.click(screen.getByRole('button', { name: 'Nhập từ file' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Nhập model trụ từ file' }));
    await pasteInto(user, dialog, 'code\tvendor\nX1\tRuihua');
    expect(await dialog.findByText(/Thiếu cột: series, display_prefix/)).toBeInTheDocument();
    expect(seen.some((r) => r.path.endsWith('/import'))).toBe(false);
  });

  it('422 import_invalid on save shows each row again and saves nothing', async () => {
    const rows = [{ row: 1, key: 'RHAC7K-L7-EU', action: 'create' as const, errors: [] }];
    const routes: Parameters<typeof fakeCsms>[0] = {
      [LIST]: list(model()),
      [IMPORT]: { status: 200, body: result({ rows, created: 1 }) },
    };
    fakeCsms(routes);
    const { user } = renderApp(PAGE, session(ADMIN));
    await screen.findByRole('row', { name: 'Model RHDC120K-D1' });
    await user.click(screen.getByRole('button', { name: 'Nhập từ file' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Nhập model trụ từ file' }));
    await pasteInto(user, dialog, `${HEAD}\n${L7}`);
    await dialog.findByRole('button', { name: 'Lưu 1 dòng' });
    // Someone else added the same code meanwhile: the save is refused row by row.
    routes[IMPORT] = {
      status: 422,
      body: {
        error: 'import_invalid',
        detail: '1 dòng có lỗi, chưa lưu dòng nào',
        ...result({
          dry_run: false,
          rows: [{ row: 1, key: 'RHAC7K-L7-EU', action: null, errors: ['Mã trùng với dòng 1'] }],
        }),
      },
    };
    await user.click(await dialog.findByRole('button', { name: 'Lưu 1 dòng' }));
    expect(await dialog.findByText('Có dòng lỗi, chưa lưu dòng nào')).toBeInTheDocument();
    expect(dialog.getByText('Mã trùng với dòng 1')).toBeInTheDocument();
  });
});

describe('Nhập từ file: chọn hoặc kéo thả file', () => {
  it('a dropped .xls is refused with a hint; a chosen .csv goes straight to the dry run', async () => {
    const seen = fakeCsms({
      [LIST]: list(model()),
      [IMPORT]: {
        status: 200,
        body: {
          dry_run: true,
          rows: [{ row: 1, key: 'RHAC7K-L7-EU', action: 'create', errors: [] }],
          created: 1,
          updated: 0,
          unchanged: 0,
        },
      },
    });
    const { user } = renderApp(PAGE, session(ADMIN));
    await screen.findByRole('row', { name: 'Model RHDC120K-D1' });
    await user.click(screen.getByRole('button', { name: 'Nhập từ file' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Nhập model trụ từ file' }));
    const input = dialog.getByLabelText('Chọn file .xlsx hoặc .csv');
    // Dropped files skip the chooser's file-type filter, so the dialog checks the name itself.
    const xls = new File(['x'], 'cu.xls', { type: 'application/vnd.ms-excel' });
    fireEvent.drop(dialog.getByRole('button', { name: /Kéo thả file/ }), {
      dataTransfer: {
        files: [xls],
        items: [{ kind: 'file', type: xls.type, getAsFile: () => xls }],
        types: ['Files'],
      },
    });
    expect(await dialog.findByText(/Chỉ nhận file \.xlsx hoặc \.csv/)).toBeInTheDocument();
    const csv =
      'code;vendor;series;display_prefix;rated_power_kw;min_voltage_v;max_voltage_v;gun1_type;gun1_max_a\n' +
      'RHAC7K-L7-EU;Ruihua;L7-EU;L7;7;200;250;Type 2;32\n';
    await user.upload(input, new File([csv], 'model.csv', { type: 'text/csv' }));
    expect(await dialog.findByRole('button', { name: 'Lưu 1 dòng' })).toBeEnabled();
    expect(dialog.getByText('Đang dùng: model.csv')).toBeInTheDocument();
    const sent = seen.find((r) => r.path.endsWith('/import'))!.body as { rows: unknown[] };
    expect(sent.rows[0]).toMatchObject({
      code: 'RHAC7K-L7-EU',
      connectors: [{ type: 'type2', max_current_a: 32 }],
    });
  });
});

describe('Mẫu xe: nhập và xuất', () => {
  it('"Nhập từ file" posts to the vehicle catalog', async () => {
    const seen = fakeCsms({
      'GET /api/admin/v1/vehicle-models': { status: 200, body: { items: [] } },
      'POST /api/admin/v1/vehicle-models/import': {
        status: 200,
        body: result2(),
      },
    });
    const { user } = renderApp('/admin/vehicle-models', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Nhập từ file' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Nhập mẫu xe từ file' }));
    await pasteInto(
      user,
      dialog,
      'brand\tmodel_name\tconnector_type\tspec_source\nBYD\tAtto 3\tCCS2\tƯớc lượng',
    );
    await dialog.findByText('Thêm mới');
    expect(seen.find((r) => r.path.endsWith('/import'))!.body).toEqual({
      rows: [
        { brand: 'BYD', model_name: 'Atto 3', connector_type: 'ccs2', spec_source: 'estimate' },
      ],
    });
    expect(screen.getByRole('button', { name: 'Xuất trang hiện tại' })).toBeDisabled();
  });
});

function result2(): ImportResult {
  return {
    dry_run: true,
    rows: [{ row: 1, key: 'BYD Atto 3', action: 'create', errors: [] }],
    created: 1,
    updated: 0,
    unchanged: 0,
  };
}

describe('T235 model guns', () => {
  it('adds through H, deletes a row by its own button, and saves eight guns without a ninth', async () => {
    const editable = model({ in_use: 0 });
    const seen = fakeCsms({
      [LIST]: list(editable),
      'PATCH /api/admin/v1/charge-point-models/1': { status: 200, body: editable },
    });
    const { user } = renderApp(PAGE, session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Model RHDC120K-D1' }));
    await user.click(row.getByRole('button', { name: 'Sửa' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Sửa model RHDC120K-D1' }));
    for (const label of ['C', 'D', 'E', 'F', 'G', 'H']) {
      await user.click(dialog.getByRole('button', { name: 'Thêm súng' }));
      await user.type(dialog.getByLabelText(`Súng ${label}: dòng tối đa (A)`), '250');
    }
    expect(dialog.queryByRole('button', { name: /Thêm súng/ })).toBeNull();
    expect(dialog.queryByLabelText('Súng I: loại đầu nối')).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Xóa súng H' }));
    expect(dialog.queryByLabelText('Súng H: dòng tối đa (A)')).toBeNull();
    expect(dialog.getByLabelText('Súng G: dòng tối đa (A)')).toHaveValue('250');
    await user.click(dialog.getByRole('button', { name: 'Thêm súng' }));
    await user.type(dialog.getByLabelText('Súng H: dòng tối đa (A)'), '300');
    await user.selectOptions(dialog.getByLabelText('Súng H: loại đầu nối'), 'gbt');
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    await screen.findByText('Đã cập nhật model RHDC120K-D1');
    expect(seen.find((r) => r.method === 'PATCH')?.body).toEqual({
      connectors: [
        ...Array.from({ length: 2 }, () => ({ type: 'ccs2', max_current_a: 200 })),
        ...Array.from({ length: 5 }, () => ({ type: 'ccs2', max_current_a: 250 })),
        { type: 'gbt', max_current_a: 300 },
      ],
    });
  });

  it('each gun row has its own delete button; the rows below move up and are relabelled', async () => {
    const editable = model({ in_use: 0 });
    const seen = fakeCsms({
      [LIST]: list(editable),
      'PATCH /api/admin/v1/charge-point-models/1': { status: 200, body: editable },
    });
    const { user } = renderApp(PAGE, session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Model RHDC120K-D1' }));
    await user.click(row.getByRole('button', { name: 'Sửa' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Sửa model RHDC120K-D1' }));
    await user.click(dialog.getByRole('button', { name: 'Thêm súng' }));
    await user.selectOptions(dialog.getByLabelText('Súng C: loại đầu nối'), 'gbt');
    await user.type(dialog.getByLabelText('Súng C: dòng tối đa (A)'), '300');
    await user.click(dialog.getByRole('button', { name: 'Xóa súng B' }));
    expect(dialog.queryByLabelText('Súng C: loại đầu nối')).toBeNull();
    expect(dialog.getByLabelText('Súng B: loại đầu nối')).toHaveValue('gbt');
    expect(dialog.getByLabelText('Súng B: dòng tối đa (A)')).toHaveValue('300');
    await user.click(dialog.getByRole('button', { name: 'Xóa súng A' }));
    // One gun left: no delete button.
    expect(dialog.queryByRole('button', { name: /Xóa súng/ })).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    await screen.findByText('Đã cập nhật model RHDC120K-D1');
    expect(seen.find((r) => r.method === 'PATCH')?.body).toEqual({
      connectors: [{ type: 'gbt', max_current_a: 300 }],
    });
  });

  it.each([
    ['gun9_type', 'CCS2', /Cột lạ: gun9_type/],
    ['gun1_type', 'CCS2', /Cột trùng: gun1_type/],
    ['', 'CCS2', /cột không có tiêu đề/],
  ])('blocks unexpected or duplicate header %s before dry run', async (header, value, message) => {
    const seen = fakeCsms({ [LIST]: list(model()) });
    const { user } = renderApp(PAGE, session(ADMIN));
    await screen.findByRole('row', { name: 'Model RHDC120K-D1' });
    await user.click(screen.getByRole('button', { name: 'Nhập từ file' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Nhập model trụ từ file' }));
    await pasteInto(
      user,
      dialog,
      `code	vendor	series	display_prefix	rated_power_kw	min_voltage_v	max_voltage_v	gun1_type	gun1_max_a	${header}
` + `X1	Ruihua	D1	D1	120	150	1000	CCS2	200	${value}`,
    );
    expect(await dialog.findByText(message)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Lưu' })).toBeDisabled();
    expect(seen.some((r) => r.path.endsWith('/import'))).toBe(false);
  });
});
