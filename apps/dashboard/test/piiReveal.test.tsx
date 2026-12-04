/**
 * T236 — "Xem đầy đủ" and "Nhật ký xem dữ liệu" on the customer page, against a fake CSMS. The page
 * shows the masked strings the CSMS sends, asks for a reason before revealing, shows the full values
 * in place, and only then offers mailto / tel links.
 */
import { screen, waitFor, within } from '@testing-library/react';
import type { CustomerVehicle, PiiAccessLogEntry, PiiReveal, UserAccount } from '@powerme/shared';
import { ADMIN, fakeCsms, renderApp, session } from './render';

const AT = '2026-12-04T03:00:00.000Z';
const masked: UserAccount = {
  id: '42',
  email: 'l***@powerme.test',
  full_name: 'N*** T*** L***',
  phone_number: '***512',
  role: 'driver',
  account_status: 'active',
  operator: null,
  staff_role: null,
  created_at: AT,
};
const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, page_size: 10 });
const vehicle = { vehicle_id: '7', plate_number: '***.45', brand: 'VinFast', model_name: 'VF e34' };
const revealed: PiiReveal = {
  driver_id: '42',
  full_name: 'Nguyễn Thị Lan',
  email: 'lan@powerme.test',
  phone_number: '+84901234512',
  plate_numbers: [{ vehicle_id: '7', plate_number: '51A-123.45', removed_at: null }],
  access_log: { id: '1', created_at: AT },
};
const USER = 'GET /api/admin/v1/users/42';
const REVEAL = 'POST /api/admin/v1/users/42/pii-reveal';
const LOG = 'GET /api/admin/v1/users/42/pii-access-log';
const REASON_LABEL = 'Lý do (bắt buộc, 10–500 ký tự)';
const errorUnder = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '');
const tab = (name: string) =>
  within(screen.getByRole('group', { name: 'Thông tin khách hàng' })).getByRole('button', { name });
const reveals = (seen: ReturnType<typeof fakeCsms>) =>
  seen.filter((r) => r.method === 'POST' && r.path.endsWith('/pii-reveal'));

async function openDialog(u: ReturnType<typeof renderApp>['user']) {
  await screen.findByRole('heading', { name: 'N*** T*** L***' });
  await u.click(screen.getByRole('button', { name: 'Xem đầy đủ' }));
  return within(screen.getByRole('dialog', { name: 'Xem đầy đủ thông tin cá nhân' }));
}

describe('Xem đầy đủ thông tin cá nhân (T236)', () => {
  it('shows the masked strings as sent, without mailto / tel links', async () => {
    fakeCsms({ [USER]: { status: 200, body: masked } });
    renderApp('/admin/customers/42', session(ADMIN));
    expect(await screen.findByRole('heading', { name: 'N*** T*** L***' })).toBeInTheDocument();
    expect(screen.getAllByText('l***@powerme.test').length).toBeGreaterThan(0);
    expect(document.querySelector('a[href^="mailto:"], a[href^="tel:"]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chép email' })).toBeNull();
  });

  it('a missing or short reason, or no field, sends nothing', async () => {
    const seen = fakeCsms({ [USER]: { status: 200, body: masked } });
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    const dialog = await openDialog(u);
    await u.click(dialog.getByRole('button', { name: 'Xem đầy đủ' }));
    expect(errorUnder(dialog.getByLabelText(REASON_LABEL))).toHaveTextContent(
      'Lý do ít nhất 10 ký tự',
    );
    await u.type(dialog.getByLabelText(REASON_LABEL), '   ngắn   ');
    await u.click(dialog.getByRole('button', { name: 'Xem đầy đủ' }));
    expect(errorUnder(dialog.getByLabelText(REASON_LABEL))).toHaveTextContent(
      'Lý do ít nhất 10 ký tự',
    );
    for (const label of ['Họ tên', 'Email', 'Số điện thoại', 'Biển số xe', 'UID thẻ RFID'])
      await u.click(dialog.getByLabelText(label));
    await u.clear(dialog.getByLabelText(REASON_LABEL));
    await u.type(dialog.getByLabelText(REASON_LABEL), 'Khiếu nại #42 cần xác minh');
    await u.click(dialog.getByRole('button', { name: 'Xem đầy đủ' }));
    expect(await dialog.findByText('Chọn ít nhất một trường')).toBeInTheDocument();
    expect(reveals(seen)).toHaveLength(0);
  });

  it('sends the chosen fields and reason, then shows the full values with links in place', async () => {
    const seen = fakeCsms({
      [USER]: { status: 200, body: masked },
      [REVEAL]: { status: 200, body: revealed },
      'GET /api/admin/v1/users/42/vehicles': {
        status: 200,
        body: page([
          {
            ...vehicle,
            is_default: true,
            removed: false,
            removed_at: null,
            created_at: AT,
          } as unknown as CustomerVehicle,
        ]),
      },
    });
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    const dialog = await openDialog(u);
    await u.click(dialog.getByLabelText('UID thẻ RFID'));
    await u.type(dialog.getByLabelText(REASON_LABEL), '  Khiếu nại #42 cần xác minh  ');
    await u.click(dialog.getByRole('button', { name: 'Xem đầy đủ' }));
    await waitFor(() => expect(reveals(seen)).toHaveLength(1));
    expect(reveals(seen)[0]!.body).toEqual({
      fields: ['full_name', 'email', 'phone_number', 'plate_numbers'],
      reason: 'Khiếu nại #42 cần xác minh',
    });
    expect(await screen.findByRole('heading', { name: 'Nguyễn Thị Lan' })).toBeInTheDocument();
    expect(screen.getByText('Đang hiện bản đầy đủ')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'lan@powerme.test' })).toHaveAttribute(
      'href',
      'mailto:lan@powerme.test',
    );
    expect(screen.getByRole('link', { name: '+84901234512' })).toHaveAttribute(
      'href',
      'tel:+84901234512',
    );
    expect(screen.getByRole('button', { name: 'Chép email' })).toBeInTheDocument();
    // Vehicles tab: the full plate replaces the masked one by vehicle_id.
    await u.click(tab('Xe'));
    expect(await screen.findByRole('row', { name: 'Xe 51A-123.45' })).toBeInTheDocument();
    // "Ẩn lại" drops the full values: back to the masked strings, no links.
    await u.click(screen.getByRole('button', { name: 'Ẩn lại' }));
    expect(await screen.findByRole('heading', { name: 'N*** T*** L***' })).toBeInTheDocument();
    expect(await screen.findByRole('row', { name: 'Xe ***.45' })).toBeInTheDocument();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  });

  it('a CSMS refusal stays in the dialog and reveals nothing', async () => {
    fakeCsms({
      [USER]: { status: 200, body: masked },
      [REVEAL]: { status: 400, body: { error: 'invalid_input', detail: 'invalid_input' } },
    });
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    const dialog = await openDialog(u);
    await u.type(dialog.getByLabelText(REASON_LABEL), 'Khiếu nại #42 cần xác minh');
    await u.click(dialog.getByRole('button', { name: 'Xem đầy đủ' }));
    expect(await dialog.findByText('Dữ liệu không hợp lệ')).toBeInTheDocument();
    expect(screen.queryByText('Đang hiện bản đầy đủ')).toBeNull();
  });

  it('"Nhật ký xem dữ liệu" lists who saw what and why', async () => {
    const entry: PiiAccessLogEntry = {
      id: '9',
      admin: { id: '1', email: 'admin@powerme.test' },
      fields: ['email', 'rfid_uids'],
      reason: 'Khiếu nại #42 cần xác minh',
      created_at: AT,
    };
    const seen = fakeCsms({
      [USER]: { status: 200, body: masked },
      [LOG]: { status: 200, body: page([entry]) },
    });
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    await screen.findByRole('heading', { name: 'N*** T*** L***' });
    await u.click(tab('Nhật ký xem dữ liệu'));
    const row = await screen.findByRole('row', { name: 'Lần xem 9' });
    expect(row).toHaveTextContent('admin@powerme.test');
    expect(row).toHaveTextContent('Email, UID thẻ RFID');
    expect(row).toHaveTextContent('Khiếu nại #42 cần xác minh');
    expect(seen.find((r) => r.path.endsWith('/pii-access-log'))?.search).toBe(
      '?page=1&page_size=10',
    );
  });
});
