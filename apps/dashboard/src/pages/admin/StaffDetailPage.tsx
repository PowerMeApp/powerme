/**
 * T246 (left over from T269): one staff account (`/admin/staff/:id`, reached from its email on
 * "Tài khoản nhân sự" and its name on Gán trạm). Its details and, for an Operator account, every
 * station it runs (T270 `sites`), each with its assignment history. Stations are assigned on the
 * Gán trạm screen. A plain Admin does not see another Admin (404 from the CSMS, ADR-0035).
 */
import { Button, Group, Loader, Table } from '@mantine/core';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { AssignedSite } from '@powerme/shared';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { useAdminUserQuery, type ApiError } from '../../core/api/api';
import { when } from '../../core/format/time';
import { InfoList } from '../../features/payments/detail';
import { ROLE, STATUS, userError } from '../../features/users/format';
import { DataTable } from '../../ui/DataTable';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';
import { HistorySheet } from './SiteAssignmentsPage';

const LIST = { label: 'Tài khoản nhân sự', to: '/admin/staff' };

export function StaffDetailPage() {
  const { id = '' } = useParams();
  const { currentData: user, error, isFetching } = useAdminUserQuery(id);
  const [history, setHistory] = useState<AssignedSite | null>(null);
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
          staff ? (
            <Button component={Link} to={`/admin/site-assignments?user=${user.id}`}>
              Gán trạm
            </Button>
          ) : undefined
        }
      />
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
              <Link to={`/admin/site-assignments?user=${user.id}`}>Gán trạm</Link>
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
    </>
  );
}
