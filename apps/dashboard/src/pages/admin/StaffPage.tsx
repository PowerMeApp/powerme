/**
 * Staff accounts (T228; was screen 28 Users & Roles, FE-19, UC-ADM-01/02, BR-P16, F-13), Admin only:
 * operator staff and admins (GET /api/admin/v1/users?role=staff_all — the CSMS filters, drivers are
 * on the Customers screen), with role and status; filters by role, status and a search (name / email
 * contains, or phone). One operating company: new staff join it, no Operator picker or filter.
 * "Tạo tài khoản" creates operator staff or an admin. Per row, in one "…" menu (column "Thao tác"):
 * Sửa, Đổi vai trò, Gán trạm, Bỏ gán trạm, Gửi link đặt lại mật khẩu (T272), Khoá / Mở khoá with a
 * note. The signed-in Admin cannot change their own role or lock themselves. No delete.
 * T246 (T270): an Operator account runs several stations; the "Trạm" column lists them, "Gán trạm"
 * opens the Gán trạm screen (UI-43) on the account, the name opens the account's page.
 * ADR-0035: one fixed master Admin. Only the master sees and manages other Admins, creates Admins,
 * changes roles and sees the account audit log; a plain Admin's list has Operator staff and their
 * own row (the CSMS filters; buttons are hidden here, the CSMS refuses the rest). Accounts that have
 * not logged in yet show "Chờ kích hoạt".
 */
import { ActionIcon, Button, Loader, Menu, Table } from '@mantine/core';
import {
  IconDots,
  IconLock,
  IconLockOpen,
  IconMailForward,
  IconMapPin,
  IconMapPinOff,
  IconPencil,
  IconPlus,
  IconUserCog,
} from '@tabler/icons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { UserAccount } from '@powerme/shared';
import { useAdminUsersQuery, useMyProfileQuery, USER_PAGE_SIZE } from '../../core/api/api';
import { AuditLog } from '../../features/users/AuditLog';
import { useSoleOperator } from '../../features/operators/useSoleOperator';
import { useAppSelector } from '../../core/store/store';
import { useDebounced } from '../../core/search/search';
import { ROLE, STATUS, userError } from '../../features/users/format';
import {
  CreateUserDialog,
  EditUserDialog,
  LockDialog,
  ResetLinkDialog,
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
const SORT_COLUMNS = ['full_name', 'email', 'role', 'account_status', 'created_at'];

type StaffRole = Exclude<UserAccount['role'], 'driver'>;
const STAFF_ROLES: StaffRole[] = ['operator_staff', 'admin'];

type Action = 'edit' | 'role' | 'lock' | 'unassign' | 'reset_link';
/** T246: the "Trạm" cell shows this many stations, then "+n". */
const SITES_SHOWN = 2;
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
  const sites = u.sites ?? [];
  return (
    <Table.Tr
      aria-label={`Tài khoản ${u.email}`}
      data-tone={u.account_status === 'suspended' ? 'major' : undefined}
    >
      <Table.Td>
        {u.role === 'admin' && !master && !self ? (
          <span className="cell-title">{u.full_name}</span>
        ) : (
          <Link className="cell-title" to={`/admin/staff/${u.id}`}>
            {u.full_name}
          </Link>
        )}
        {u.is_master && (
          <>
            {' '}
            <StatusBadge tone="ok" size="sm">
              Quản trị viên chính
            </StatusBadge>
          </>
        )}
        {u.activated === false && (
          <>
            {' '}
            <StatusBadge tone="major" size="sm">
              Chờ kích hoạt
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
      <Table.Td>{ROLE[u.role]}</Table.Td>
      <Table.Td>
        {u.role !== 'operator_staff' ? (
          <span className="muted">—</span>
        ) : sites.length ? (
          <>
            {sites.slice(0, SITES_SHOWN).map((st, i) => (
              <span key={st.site_id}>
                {i > 0 && ', '}
                <Link to={`/admin/sites/${st.site_id}`} title={st.site_name}>
                  {st.site_code}
                </Link>
              </span>
            ))}
            {sites.length > SITES_SHOWN && (
              <>
                {' '}
                <Link
                  className="muted small"
                  to={`/admin/staff/${u.id}`}
                  aria-label={`Xem cả ${sites.length} trạm của ${u.email}`}
                >
                  +{sites.length - SITES_SHOWN}
                </Link>
              </>
            )}
          </>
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
        {/* One "…" menu per row so the actions never widen the table. */}
        <Menu position="bottom-end" withinPortal shadow="md">
          <Menu.Target>
            <ActionIcon variant="subtle" color="slate" aria-label={`Thao tác cho ${u.email}`}>
              <IconDots size={18} aria-hidden="true" />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => onAction('edit')}>
              Sửa
            </Menu.Item>
            {master && !self && (
              <Menu.Item leftSection={<IconUserCog size={16} />} onClick={() => onAction('role')}>
                Đổi vai trò
              </Menu.Item>
            )}
            {u.role === 'operator_staff' && u.account_status === 'active' && (
              <Menu.Item
                component={Link}
                to={`/admin/site-assignments?user=${u.id}`}
                leftSection={<IconMapPin size={16} />}
              >
                Gán trạm
              </Menu.Item>
            )}
            {u.role === 'operator_staff' && sites.length > 0 && (
              <Menu.Item
                leftSection={<IconMapPinOff size={16} />}
                onClick={() => onAction('unassign')}
              >
                Bỏ gán trạm
              </Menu.Item>
            )}
            {/* T272: Operator staff by any Admin, an Admin by the master only; never oneself. */}
            {!self && u.account_status === 'active' && (u.role !== 'admin' || master) && (
              <Menu.Item
                leftSection={<IconMailForward size={16} />}
                onClick={() => onAction('reset_link')}
              >
                Gửi link đặt lại mật khẩu
              </Menu.Item>
            )}
            {!self && u.account_status !== 'closed' && (
              <>
                <Menu.Divider />
                <Menu.Item
                  color={u.account_status === 'active' ? 'danger' : undefined}
                  leftSection={
                    u.account_status === 'active' ? (
                      <IconLock size={16} />
                    ) : (
                      <IconLockOpen size={16} />
                    )
                  }
                  onClick={() => onAction('lock')}
                >
                  {u.account_status === 'active' ? 'Khoá' : 'Mở khoá'}
                </Menu.Item>
              </>
            )}
          </Menu.Dropdown>
        </Menu>
      </Table.Td>
    </Table.Tr>
  );
}

export function StaffPage() {
  const selfId = useAppSelector((s) => s.auth.user?.user_id);
  // ADR-0035: the CSMS decides; this only hides what a plain Admin cannot do.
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
  const [created, setCreated] = useState<string | null>(null);
  const done = (text: string, createdId?: string) => {
    setDialog(null);
    setCreated(createdId ?? null);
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
              setCreated(null);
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
      {note && (
        <Notice tone={note.tone}>
          {note.text}
          {created && (
            <>
              {'. '}
              <Link to={`/admin/site-assignments?user=${created}`}>Gán trạm ngay</Link>
            </>
          )}
        </Notice>
      )}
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
              <Table.Th scope="col">Trạm</Table.Th>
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
        <CreateUserDialog
          operators={operatorList}
          canCreateAdmin={master}
          onDone={done}
          onCancel={() => setDialog(null)}
        />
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
      {dialog?.kind === 'reset_link' && (
        <ResetLinkDialog user={dialog.user} onDone={done} onCancel={() => setDialog(null)} />
      )}
      {master && <AuditLog />}
    </>
  );
}
