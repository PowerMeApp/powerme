/**
 * T246 — Gán trạm (UI-43, UC-ADM-15, BR-P61–P64) and the staff account page, against a fake CSMS:
 * one Operator account runs several stations, a station has at most one account, moving a station
 * is unassign then assign, a 409 shows the tracker's text. TC-F17-01 / TC-F17-02.
 */
import { screen, waitFor, within } from '@testing-library/react';
import type { AssignmentOperator, AssignmentSite, UserAccount } from '@powerme/shared';
import { ADMIN, fakeCsms, renderApp, session } from './render';

const LIST = 'GET /api/admin/v1/site-assignments';
const st = (id: string, code: string, operator_id = '1'): AssignmentSite => ({
  site_id: id,
  site_code: code,
  site_name: `Trạm ${code}`,
  operator_id,
  operator_name: operator_id === '1' ? 'An Phát EV' : 'Đơn vị khác',
});
const op = (id: string, over: Partial<AssignmentOperator> = {}): AssignmentOperator => ({
  operator_user_id: id,
  operator_id: '1',
  operator_name: 'An Phát EV',
  full_name: `Operator ${id}`,
  email: `op${id}@powerme.test`,
  account_status: 'active',
  operator_status: 'active',
  sites: [],
  ...over,
});
const A = op('10', { full_name: 'Operator A', sites: [st('7', 'HCM-Q1')] });
const B = op('11', { full_name: 'Operator B', sites: [st('9', 'HCM-Q9')] });
const LOCKED = op('12', { full_name: 'Bị khoá', account_status: 'suspended' });
const assignments = (operators = [A, B, LOCKED]) => ({
  status: 200,
  body: {
    operators,
    unassigned_sites: [st('8', 'HCM-Q3'), st('20', 'HCM-Q2'), st('30', 'DN-01', '2')],
  },
});
const ok = (siteId: string, user: string | null) => ({
  status: 200,
  body: { site_id: siteId, operator_user_id: user },
});
const puts = (seen: { method: string; path: string; body: unknown }[]) =>
  seen.filter((r) => r.method === 'PUT').map((r) => [r.path, r.body]);

describe('Gán trạm (T246, UI-43)', () => {
  it('TC-F17-01: assigns two free stations of the company to Operator A in one go', async () => {
    const seen = fakeCsms({
      [LIST]: assignments(),
      'PUT /api/admin/v1/sites/8/operator': ok('8', '10'),
      'PUT /api/admin/v1/sites/20/operator': ok('20', '10'),
    });
    const { user } = renderApp('/admin/site-assignments', session(ADMIN));
    const nav = within(await screen.findByRole('navigation', { name: 'Tài khoản Operator' }));
    expect(nav.getByRole('button', { name: /Operator A/ })).toHaveAttribute('aria-current', 'true');
    expect(nav.getByText('Đã khoá')).toBeInTheDocument();
    const add = within(screen.getByRole('region', { name: 'Gán thêm trạm' }));
    // Only the free stations of Operator A's company, not DN-01 of another company.
    const boxes = add.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    expect(add.queryByLabelText('DN-01 · Trạm DN-01')).toBeNull();
    await user.click(add.getByLabelText('HCM-Q3 · Trạm HCM-Q3'));
    await user.click(add.getByLabelText('HCM-Q2 · Trạm HCM-Q2'));
    await user.click(add.getByRole('button', { name: 'Gán 2 trạm' }));
    expect(
      await screen.findByText('Đã gán HCM-Q3, HCM-Q2 cho op10@powerme.test'),
    ).toBeInTheDocument();
    expect(puts(seen)).toEqual([
      ['/api/admin/v1/sites/8/operator', { operator_user_id: '10' }],
      ['/api/admin/v1/sites/20/operator', { operator_user_id: '10' }],
    ]);
  });

  it('a station taken meanwhile: 409 shows "Trạm này đã có Operator phụ trách."', async () => {
    fakeCsms({
      [LIST]: assignments(),
      'PUT /api/admin/v1/sites/8/operator': {
        status: 409,
        body: { error: 'site_has_operator', detail: 'taken' },
      },
    });
    const { user } = renderApp('/admin/site-assignments?user=10', session(ADMIN));
    const add = within(await screen.findByRole('region', { name: 'Gán thêm trạm' }));
    await user.click(add.getByLabelText('HCM-Q3 · Trạm HCM-Q3'));
    await user.click(add.getByRole('button', { name: 'Gán 1 trạm' }));
    expect(
      await add.findByText('HCM-Q3 · Trạm HCM-Q3: Trạm này đã có Operator phụ trách.'),
    ).toBeInTheDocument();
  });

  it('moves a station to Operator B with a confirmation: unassign, then assign', async () => {
    const seen = fakeCsms({
      [LIST]: assignments(),
      'PUT /api/admin/v1/sites/7/operator': ok('7', null),
    });
    const { user } = renderApp('/admin/site-assignments?user=10', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: /HCM-Q1 · Trạm HCM-Q1/ }));
    await user.click(row.getByRole('button', { name: 'Chuyển' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Chuyển trạm HCM-Q1' }));
    // Only active accounts of the same company: B, not the locked one.
    expect(
      [...(dialog.getByLabelText('Chuyển sang tài khoản') as HTMLSelectElement).options].map(
        (o) => o.value,
      ),
    ).toEqual(['11']);
    expect(
      dialog.getByText(/sẽ thôi do op10@powerme.test phụ trách và giao cho op11/),
    ).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Chuyển trạm' }));
    expect(
      await screen.findByText('Đã chuyển HCM-Q1 từ op10@powerme.test sang op11@powerme.test'),
    ).toBeInTheDocument();
    expect(puts(seen)).toEqual([
      ['/api/admin/v1/sites/7/operator', { operator_user_id: null }],
      ['/api/admin/v1/sites/7/operator', { operator_user_id: '11' }],
    ]);
  });

  it('unassigns a station; the history drawer lists who did what', async () => {
    const seen = fakeCsms({
      [LIST]: assignments(),
      'PUT /api/admin/v1/sites/7/operator': ok('7', null),
      'GET /api/admin/v1/sites/7/assignment-events': {
        status: 200,
        body: {
          items: [
            {
              id: '1',
              site_id: '7',
              operator_user_id: '10',
              operator_name: 'Operator A',
              operator_email: 'op10@powerme.test',
              actor_id: '1',
              actor_name: 'Quản trị',
              action: 'assign',
              created_at: '2026-12-20T03:00:00.000Z',
            },
          ],
        },
      },
    });
    const { user } = renderApp('/admin/site-assignments?user=10', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: /HCM-Q1 · Trạm HCM-Q1/ }));
    await user.click(row.getByRole('button', { name: 'Lịch sử' }));
    const sheet = within(await screen.findByRole('dialog', { name: /Lịch sử gán trạm HCM-Q1/ }));
    expect(await sheet.findByRole('row', { name: /Quản trị/ })).toHaveTextContent('Gán');
    await user.click(sheet.getByRole('button', { name: 'Đóng' }));
    await user.click(row.getByRole('button', { name: 'Bỏ gán' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Bỏ gán trạm HCM-Q1' }));
    expect(dialog.getByText(/không còn trạm nào nên chưa dùng được màn vận hành/)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Bỏ gán' }));
    expect(await screen.findByText('Đã bỏ gán HCM-Q1 khỏi op10@powerme.test')).toBeInTheDocument();
    expect(puts(seen)).toEqual([['/api/admin/v1/sites/7/operator', { operator_user_id: null }]]);
  });

  it('a locked account gets no new stations; the search filters the list', async () => {
    fakeCsms({ [LIST]: assignments() });
    const { user } = renderApp('/admin/site-assignments?user=12', session(ADMIN));
    const add = within(await screen.findByRole('region', { name: 'Gán thêm trạm' }));
    expect(add.getByText(/Tài khoản đang bị khoá, không gán thêm trạm được/)).toBeVisible();
    expect(add.queryAllByRole('checkbox')).toHaveLength(0);
    await user.type(screen.getByLabelText('Tìm tài khoản Operator'), 'operator b');
    const nav = within(screen.getByRole('navigation', { name: 'Tài khoản Operator' }));
    await waitFor(() => expect(nav.getAllByRole('button')).toHaveLength(1));
    expect(nav.getByRole('button', { name: /Operator B/ })).toBeInTheDocument();
  });

  it('is in the "Trạm & trụ" menu of the Admin', async () => {
    fakeCsms({ [LIST]: assignments() });
    renderApp('/admin/site-assignments', session(ADMIN));
    expect(await screen.findByRole('link', { name: 'Gán trạm' })).toHaveAttribute(
      'href',
      '/admin/site-assignments',
    );
  });
});

describe('Trang tài khoản nhân sự (T246)', () => {
  const account: UserAccount = {
    id: '10',
    email: 'op10@powerme.test',
    full_name: 'Operator A',
    phone_number: null,
    role: 'operator_staff',
    account_status: 'active',
    operator: { id: '1', legal_name: 'An Phát EV' },
    site_id: '7',
    site_code: 'HCM-Q1',
    sites: [
      { site_id: '7', site_code: 'HCM-Q1', site_name: 'Trạm HCM-Q1' },
      { site_id: '8', site_code: 'HCM-Q3', site_name: 'Trạm HCM-Q3' },
    ],
    created_at: '2026-12-01T03:00:00.000Z',
    activated: true,
  };

  it('TC-F17-02 (Admin side): shows every assigned station and links to Gán trạm', async () => {
    fakeCsms({ 'GET /api/admin/v1/users/10': { status: 200, body: account } });
    renderApp('/admin/staff/10', session(ADMIN));
    expect(await screen.findByRole('heading', { level: 1, name: 'Operator A' })).toBeVisible();
    const region = within(screen.getByRole('region', { name: 'Trạm được giao' }));
    expect(region.getByRole('link', { name: 'HCM-Q1 · Trạm HCM-Q1' })).toHaveAttribute(
      'href',
      '/admin/sites/7',
    );
    expect(region.getByRole('link', { name: 'HCM-Q3 · Trạm HCM-Q3' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Gán trạm' })).toHaveAttribute(
      'href',
      '/admin/site-assignments?user=10',
    );
  });

  it('an account hidden from this Admin (404) says not found', async () => {
    fakeCsms({});
    renderApp('/admin/staff/99', session(ADMIN));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Không tìm thấy tài khoản nhân sự này.',
    );
  });
});
