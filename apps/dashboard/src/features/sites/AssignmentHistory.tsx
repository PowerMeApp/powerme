/**
 * T270 / T246: a station's Operator assignment history (GET /admin/v1/sites/{id}/assignment-events),
 * newest first: who was assigned or unassigned, by which Admin, when. The "Lịch sử gán" tab of the
 * Admin station page, and a side sheet from each station of the staff detail page.
 */
import { Button, Group, Loader, Table, Text } from '@mantine/core';
import { Link } from 'react-router';
import type { AssignedSite } from '@powerme/shared';
import { errorMessage, useSiteAssignmentEventsQuery } from '../../core/api/api';
import { when } from '../../core/format/time';
import { DataTable } from '../../ui/DataTable';
import { Notice } from '../../ui/Notice';
import { Sheet } from '../../ui/Sheet';
import { StatusBadge } from '../../ui/StatusBadge';

const ACTION = { assign: 'Gán', unassign: 'Bỏ gán' } as const;

export function HistorySheet({
  site,
  onClose,
}: {
  site: Pick<AssignedSite, 'site_id' | 'site_code' | 'site_name'>;
  onClose: () => void;
}) {
  return (
    <Sheet title={`Lịch sử gán trạm ${site.site_code} · ${site.site_name}`} onClose={onClose}>
      <AssignmentHistory siteId={site.site_id} />
      <Group justify="flex-end" mt="md">
        <Button variant="default" onClick={onClose}>
          Đóng
        </Button>
      </Group>
    </Sheet>
  );
}

export function AssignmentHistory({ siteId }: { siteId: string }) {
  const { data, error, isLoading } = useSiteAssignmentEventsQuery(siteId);
  if (isLoading) return <Loader size="sm" aria-label="Đang tải lịch sử…" />;
  if (error) return <Notice tone="error">{errorMessage(error)}</Notice>;
  const items = data?.items ?? [];
  if (!items.length) return <Text className="muted small">Trạm chưa có lần gán nào.</Text>;
  return (
    <DataTable label="Lịch sử gán trạm" minWidth={480}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th scope="col">Thời điểm</Table.Th>
          <Table.Th scope="col">Thao tác</Table.Th>
          <Table.Th scope="col">Tài khoản nhân viên vận hành</Table.Th>
          <Table.Th scope="col">Admin thực hiện</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {items.map((e) => (
          <Table.Tr key={e.id}>
            <Table.Td className="nowrap">{when(e.created_at)}</Table.Td>
            <Table.Td>
              <StatusBadge tone={e.action === 'assign' ? 'ok' : 'muted'} size="sm">
                {ACTION[e.action]}
              </StatusBadge>
            </Table.Td>
            <Table.Td>
              {e.operator_user_id ? (
                <Link to={`/admin/staff/${e.operator_user_id}`}>
                  {e.operator_name ?? `#${e.operator_user_id}`}
                </Link>
              ) : (
                <span className="muted">—</span>
              )}
              {e.operator_email && <div className="muted small">{e.operator_email}</div>}
            </Table.Td>
            <Table.Td>{e.actor_name ?? `#${e.actor_id}`}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </DataTable>
  );
}
