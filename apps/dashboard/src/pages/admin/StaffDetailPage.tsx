/**
 * T246 (left over from T269): one staff account (`/admin/staff/:id`, reached from its email on
 * "Tài khoản nhân sự" and from "Nhân viên phụ trách" on "Trạm sạc"). Its details and, for an Operator
 * account, every station it runs (T270 `sites`), each with its assignment history; "Gán trạm"
 * opens AssignStationsDialog (free stations). The header has every action of the
 * account's "…" menu on "Tài khoản nhân sự" (StaffActions: Sửa, Gán trạm, Khoá as buttons; Đổi vai
 * trò, Bỏ gán trạm, Gửi link đặt lại mật khẩu in "…"). A plain Admin does not see another Admin
 * (404 from the CSMS, ADR-0035).
 */
import { ActionIcon, Anchor, Button, Group, Loader, Menu, Table } from '@mantine/core';
import { IconDots } from '@tabler/icons-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { AssignedSite } from '@powerme/shared';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { useAdminUserQuery, useMyProfileQuery, type ApiError } from '../../core/api/api';
import { useAppSelector } from '../../core/store/store';
import { when } from '../../core/format/time';
import { InfoList } from '../../features/payments/detail';
import { ROLE, STATUS, userError } from '../../features/users/format';
import { DataTable } from '../../ui/DataTable';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';
import { HistorySheet } from '../../features/sites/AssignmentHistory';
import {
  StaffActionDialog,
  staffActions,
  type StaffAction,
} from '../../features/users/StaffActions';

const LIST = { label: 'Tài khoản nhân sự', to: '/admin/staff' };

export function StaffDetailPage() {
  const { id = '' } = useParams();
  const { currentData: user, error, isFetching, refetch } = useAdminUserQuery(id);
  const selfId = useAppSelector((s) => s.auth.user?.user_id);
  const master = useMyProfileQuery().data?.is_master === true;
  const [history, setHistory] = useState<AssignedSite | null>(null);
  const [action, setAction] = useState<StaffAction | null>(null);
  const [note, setNote] = useState<Note>(null);
  if (!user && isFetching) return <Loader size="sm" aria-label="Đang tải…" />;
  if (!user || user.role === 'driver') {
    const missing = !user || [400, 404].includes(Number((error as ApiError | undefined)?.status));
    return (
      <>
        <Breadcrumbs items={[LIST, { label: missing ? 'Không tìm thấy' : `#${id}` }]} />
        <Notice tone={missing ? 'warn' : 'error'} role="alert">
          {missing ? 'Không tìm thấy tài khoản nhân sự này.' : userError(error)}
        </Notice>
      </>
    );
  }
  const [label, tone] = STATUS[user.account_status];
  const staff = user.role === 'operator_staff';
  const sites = user.sites ?? [];
  const actions = staffActions(user, user.id === selfId, master);
  const more = actions.filter((a) => !a.main);
  const open = (kind: StaffAction) => {
    setNote(null);
    setAction(kind);
  };
  return (
    <>
      <PageHeader
        crumbs={[LIST, { label: user.email }]}
        title={user.full_name}
        badges={
          <>
            <StatusBadge tone={tone}>{label}</StatusBadge>
            {user.is_master && <StatusBadge tone="gold">Quản trị viên chính</StatusBadge>}
            {user.activated === false && <StatusBadge tone="major">Chờ kích hoạt</StatusBadge>}
          </>
        }
        subtitle={ROLE[user.role]}
        actions={
          <Group gap="sm">
            {actions
              .filter((a) => a.main)
              .map(({ kind, label, icon: Icon, danger }) => (
                <Button
                  key={kind}
                  variant={kind === 'assign' ? 'filled' : 'default'}
                  color={danger ? 'danger' : undefined}
                  leftSection={<Icon size={16} aria-hidden="true" />}
                  onClick={() => open(kind)}
                >
                  {label}
                </Button>
              ))}
            {more.length > 0 && (
              <Menu position="bottom-end" withinPortal shadow="md">
                <Menu.Target>
                  <ActionIcon
                    variant="default"
                    size="lg"
                    aria-label={`Thao tác khác cho ${user.email}`}
                  >
                    <IconDots size={18} aria-hidden="true" />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  {more.map(({ kind, label, icon: Icon }) => (
                    <Menu.Item
                      key={kind}
                      leftSection={<Icon size={16} />}
                      onClick={() => open(kind)}
                    >
                      {label}
                    </Menu.Item>
                  ))}
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
        }
      />
      {note && (
        <Notice tone={note.tone} role="status">
          {note.text}
        </Notice>
      )}
      <InfoList
        rows={[
          ['Email', user.email],
          ['Số điện thoại', user.phone_number ?? '—'],
          ['Vai trò', ROLE[user.role]],
          ...(staff
            ? [['Đơn vị vận hành', user.operator?.legal_name ?? '—'] as [string, string]]
            : []),
          ['Trạng thái', label],
          ['Ngày tạo', when(user.created_at)],
        ]}
      />
      {staff && (
        <section aria-label="Trạm được giao" className="detail-section">
          <h2 className="section-title">Trạm được giao ({sites.length})</h2>
          {sites.length === 0 ? (
            <Notice tone="warn">
              Tài khoản chưa được gán trạm nào nên chưa dùng được màn vận hành.{' '}
              <Anchor component="button" type="button" onClick={() => open('assign')}>
                Gán trạm
              </Anchor>
            </Notice>
          ) : (
            <DataTable label="Trạm được giao" minWidth={420}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Trạm</Table.Th>
                  <Table.Th>Thao tác</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {sites.map((s) => (
                  <Table.Tr key={s.site_id}>
                    <Table.Td>
                      <Link className="cell-title" to={`/admin/sites/${s.site_id}`}>
                        {s.site_code} · {s.site_name}
                      </Link>
                      {s.site_id === user.site_id && sites.length > 1 && (
                        <span className="muted small"> · trạm mặc định</span>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Group gap="xs">
                        <Button size="xs" variant="default" onClick={() => setHistory(s)}>
                          Lịch sử
                        </Button>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </DataTable>
          )}
        </section>
      )}
      {history && <HistorySheet site={history} onClose={() => setHistory(null)} />}
      {action && (
        <StaffActionDialog
          action={action}
          user={user}
          onCancel={() => setAction(null)}
          onStale={() => void refetch()}
          onDone={(text) => {
            setAction(null);
            setNote({ tone: 'ok', text });
          }}
        />
      )}
    </>
  );
}
