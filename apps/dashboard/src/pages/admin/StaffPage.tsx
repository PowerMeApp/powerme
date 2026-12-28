/**
 * Staff accounts (T228; was screen 28 Users & Roles, FE-19, UC-ADM-01/02, BR-P16, F-13), Admin only:
 * operator staff and admins (GET /api/admin/v1/users?role=staff_all — the CSMS filters, drivers are
 * on the Customers screen), with role and status; filters by role, status and a search (name / email
 * contains, or phone). One operating company: new staff join it, no Operator picker or filter.
 * "Tạo tài khoản" creates operator staff or an admin. Per row: Sửa, Đổi vai trò, Khoá / Mở khoá with
 * a note. The signed-in Admin cannot change their own role or lock themselves. No delete.
 * T210 (BR-P58): operator staff can be assigned or unassigned from their one site.
 * ADR-0034: only a master Admin acts on Admin rows (the CSMS refuses the rest; the buttons are
 * hidden here), grants / removes the master flag and sees the account audit log. Invited accounts
 * without a password show "Chưa đặt mật khẩu" with "Gửi lại lời mời".
 */
import { Button, Group, Loader, Table } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { UserAccount } from '@powerme/shared';
import { useAdminUsersQuery, useMyProfileQuery, USER_PAGE_SIZE } from '../../core/api/api';
import { AuditLog } from '../../features/users/AuditLog';
import { useSoleOperator } from '../../features/operators/useSoleOperator';
import { useAppSelector } from '../../core/store/store';
import { useDebounced } from '../../core/search/search';
import { ROLE, STAFF_ROLE, STATUS, userError } from '../../features/users/format';
import {
  CreateUserDialog,
  EditUserDialog,
  InviteDialog,
  LockDialog,
  MasterDialog,
  RoleDialog,
  UnassignSiteDialog,
} from '../../features/users/UserDialogs';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput, SelectFilter } from '../../ui/FilterBar';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import { SortTh, useSort } from '../../ui/sort';

/** Columns the API can sort by. */
const SORT_COLUMNS = ['full_name', 'email', 'role', 'site_code', 'account_status', 'created_at'];

type StaffRole = Exclude<UserAccount['role'], 'driver'>;
const STAFF_ROLES: StaffRole[] = ['operator_staff', 'admin'];

type Action = 'edit' | 'role' | 'lock' | 'unassign' | 'master' | 'invite';
type Dialog = { kind: 'create' } | { kind: Action; user: UserAccount };

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

function Row({
  u,
  self,
  master,
  onAction,
}: {
  u: UserAccount;
  self: boolean;
  /** The signed-in Admin is a master Admin. */
  master: boolean;
  onAction: (kind: Action) => void;
}) {
  const [label, tone] = STATUS[u.account_status];
  // ADR-0034: another Admin's row is a master Admin's business (self-edit is on "Hồ sơ của tôi").
  const locked = u.role === 'admin' && !self && !master;
  const invite = u.password_set === false && u.account_status === 'active';
  return (
    <Table.Tr
      aria-label={`Tài khoản ${u.email}`}
      data-tone={u.account_status === 'suspended' ? 'major' : undefined}
    >
      <Table.Td>
        <span className="cell-title">{u.full_name}</span>
        {u.is_master && (
          <>
            {' '}
            <StatusBadge tone="ok" size="sm">
              Quản trị viên chính
            </StatusBadge>
          </>
        )}
        {u.password_set === false && (
          <>
            {' '}
            <StatusBadge tone="major" size="sm">
              Chưa đặt mật khẩu
            </StatusBadge>
          </>
        )}
        {self && (
          <>
            {' '}
            <StatusBadge tone="muted" size="sm">
              Bạn
            </StatusBadge>
          </>
        )}
      </Table.Td>
      <Table.Td>
        {u.email}
        {u.phone_number && <div className="muted small">{u.phone_number}</div>}
      </Table.Td>
      <Table.Td>
        {ROLE[u.role]}
        {u.role === 'operator_staff' && (
          <div className="muted small">{u.staff_role ? STAFF_ROLE[u.staff_role] : ''}</div>
        )}
      </Table.Td>
      <Table.Td>
        {u.role !== 'operator_staff' ? (
          <span className="muted">—</span>
        ) : u.site_id ? (
          <Link to={`/admin/sites/${u.site_id}`}>{u.site_code ?? u.site_id}</Link>
        ) : (
          <StatusBadge tone="major" size="sm">
            Chưa gán trạm
          </StatusBadge>
        )}
      </Table.Td>
      <Table.Td>
        <StatusBadge tone={tone}>{label}</StatusBadge>
      </Table.Td>
      <Table.Td className="nowrap">{day(u.created_at)}</Table.Td>
      <Table.Td>
        {locked ? (
          <span className="muted small">Chỉ Quản trị viên chính</span>
        ) : (
          <Group gap={6} wrap="nowrap">
            <Button
              type="button"
              size="compact-sm"
              variant="light"
              onClick={() => onAction('edit')}
            >
              Sửa
            </Button>
            {invite && (
              <Button
                type="button"
                size="compact-sm"
                variant="default"
                onClick={() => onAction('invite')}
              >
                Gửi lại lời mời
              </Button>
            )}
            {master && u.role === 'admin' && !self && (
              <Button
                type="button"
                size="compact-sm"
                variant="default"
                onClick={() => onAction('master')}
              >
                {u.is_master ? 'Gỡ quyền chính' : 'Cấp quyền chính'}
              </Button>
            )}
            {!self && (
              <Button
                type="button"
                size="compact-sm"
                variant="default"
                onClick={() => onAction('role')}
              >
                Đổi vai trò
              </Button>
            )}
            {u.role === 'operator_staff' && u.site_id && (
              <Button
                type="button"
                size="compact-sm"
                variant="default"
                onClick={() => onAction('unassign')}
              >
                Bỏ gán trạm
              </Button>
            )}
            {!self && u.account_status !== 'closed' && (
              <Button
                type="button"
                size="compact-sm"
                variant="default"
                onClick={() => onAction('lock')}
              >
                {u.account_status === 'active' ? 'Khoá' : 'Mở khoá'}
              </Button>
            )}
          </Group>
        )}
      </Table.Td>
    </Table.Tr>
  );
}

export function StaffPage() {
  const selfId = useAppSelector((s) => s.auth.user?.user_id);
  // ADR-0034: the CSMS decides; this only hides what a plain Admin cannot do.
  const master = useMyProfileQuery().data?.is_master === true;
  const [role, setRole] = useState<StaffRole | ''>('');
  const [status, setStatus] = useState<UserAccount['account_status'] | ''>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const sort = useSort(SORT_COLUMNS, () => setPage(1));
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [note, setNote] = useState<Note>(null);
  const q = useDebounced(search);
  const { operator } = useSoleOperator();
  const operatorList = operator ? [operator] : [];
  // `q` needs 2+ characters on the server; shorter text is not sent.
  const query = q.trim().length >= 2 ? q : '';
  const { data, error, isLoading, refetch } = useAdminUsersQuery({
    ...(sort.value ? { sort: sort.value } : {}),
    page,
    role: role || 'staff_all',
    ...(status ? { account_status: status } : {}),
    ...(query ? { q: query } : {}),
  });
  const total = data?.total ?? 0;
  const pages = pageCount(total, USER_PAGE_SIZE);
  if (data && page > pages) setPage(pages);
  const filtered = !!(role || status || query);
  const done = (text: string) => {
    setDialog(null);
    setNote({ tone: 'ok', text });
  };

  const first = ((data?.page ?? 1) - 1) * (data?.page_size ?? USER_PAGE_SIZE) + 1;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Tài khoản nhân sự' }]}
        title="Tài khoản nhân sự"
        actions={
          <Button
            leftSection={<IconPlus size={16} aria-hidden="true" />}
            onClick={() => {
              setNote(null);
              setDialog({ kind: 'create' });
            }}
          >
            Tạo tài khoản
          </Button>
        }
      />
      <FilterBar>
        <SearchInput
          label="Tìm tài khoản"
          value={search}
          placeholder="Tên, email hoặc số điện thoại"
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Vai trò"
          value={role}
          options={[['', 'Tất cả'], ...STAFF_ROLES.map((r) => [r, ROLE[r]] as const)]}
          onChange={(v) => {
            setRole(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={[
            ['', 'Tất cả'],
            ...(Object.keys(STATUS) as UserAccount['account_status'][]).map(
              (k) => [k, STATUS[k][0]] as const,
            ),
          ]}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
      </FilterBar>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{userError(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {filtered ? 'Không có tài khoản nào khớp bộ lọc.' : 'Chưa có tài khoản nhân sự nào.'}
        </EmptyState>
      ) : (
        <DataTable
          minWidth={1040}
          footer={
            <Pager
              first={first}
              last={first + data.items.length - 1}
              total={total}
              page={page}
              pages={pages}
              onPage={setPage}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <SortTh by={sort} column="full_name">
                Họ tên
              </SortTh>
              <SortTh by={sort} column="email">
                Email · điện thoại
              </SortTh>
              <SortTh by={sort} column="role">
                Vai trò
              </SortTh>
              <SortTh by={sort} column="site_code">
                Trạm
              </SortTh>
              <SortTh by={sort} column="account_status">
                Trạng thái
              </SortTh>
              <SortTh by={sort} column="created_at" first="desc">
                Ngày tạo
              </SortTh>
              <Table.Th scope="col">Thao tác</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((u) => (
              <Row
                key={u.id}
                u={u}
                self={u.id === selfId}
                master={master}
                onAction={(kind) => {
                  setNote(null);
                  setDialog({ kind, user: u });
                }}
              />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {dialog?.kind === 'create' && (
        <CreateUserDialog operators={operatorList} onDone={done} onCancel={() => setDialog(null)} />
      )}
      {dialog?.kind === 'edit' && (
        <EditUserDialog user={dialog.user} onDone={done} onCancel={() => setDialog(null)} />
      )}
      {dialog?.kind === 'unassign' && (
        <UnassignSiteDialog user={dialog.user} onDone={done} onCancel={() => setDialog(null)} />
      )}
      {dialog?.kind === 'role' && (
        <RoleDialog
          user={dialog.user}
          operators={operatorList}
          onDone={done}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'lock' && (
        <LockDialog
          user={dialog.user}
          onDone={done}
          onCancel={() => setDialog(null)}
          onStale={() => void refetch()}
        />
      )}
      {dialog?.kind === 'master' && (
        <MasterDialog user={dialog.user} onDone={done} onCancel={() => setDialog(null)} />
      )}
      {dialog?.kind === 'invite' && (
        <InviteDialog user={dialog.user} onDone={done} onCancel={() => setDialog(null)} />
      )}
      {master && <AuditLog />}
    </>
  );
}
