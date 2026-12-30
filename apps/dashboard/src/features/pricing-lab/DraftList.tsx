/**
 * T257 the Admin's draft prices (GET …/tariff-versions: drafts only, last edited first): scope,
 * planned start, who created it, when it was last saved; open, delete (asked by the page), new.
 */
import { Button, Group, Table, VisuallyHidden } from '@mantine/core';
import type { TariffVersion } from '@powerme/shared';
import { when } from '../../core/format/time';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { pageCount, Pager } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import { dayLabel, personName, planScope } from '../pricing/format';

export const DRAFT_PAGE_SIZE = 20;

export function DraftList({
  items,
  total,
  page,
  onPage,
  openId,
  onOpen,
  onDelete,
}: {
  items: readonly TariffVersion[];
  total: number;
  page: number;
  onPage: (p: number) => void;
  openId: string | null;
  onOpen: (v: TariffVersion) => void;
  onDelete: (v: TariffVersion) => void;
}) {
  if (!items.length) return <EmptyState>Chưa có bộ giá nháp nào.</EmptyState>;
  return (
    <DataTable
      label="Bộ giá nháp"
      minWidth={720}
      maxHeight={360}
      footer={
        total > DRAFT_PAGE_SIZE && (
          <Pager
            label="Phân trang bộ giá nháp"
            first={(page - 1) * DRAFT_PAGE_SIZE + 1}
            last={Math.min(page * DRAFT_PAGE_SIZE, total)}
            total={total}
            page={page}
            pages={pageCount(total, DRAFT_PAGE_SIZE)}
            onPage={onPage}
          />
        )
      }
    >
      <Table.Thead>
        <Table.Tr>
          <Table.Th scope="col">Phạm vi</Table.Th>
          <Table.Th scope="col">Ngày dự kiến</Table.Th>
          <Table.Th scope="col">Người tạo</Table.Th>
          <Table.Th scope="col">Sửa lần cuối</Table.Th>
          <Table.Th scope="col">
            <VisuallyHidden>Thao tác</VisuallyHidden>
          </Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {items.map((v) => (
          <Table.Tr key={v.id} aria-label={`Nháp #${v.id}`}>
            <Table.Td>
              {planScope(v)}
              {v.id === openId && (
                <>
                  {' '}
                  <StatusBadge tone="ok" size="xs">
                    Đang mở
                  </StatusBadge>
                </>
              )}
            </Table.Td>
            <Table.Td className="nowrap">{dayLabel(v.effective_from)}</Table.Td>
            <Table.Td>{personName(v.created_by)}</Table.Td>
            <Table.Td className="nowrap">{when(v.updated_at)}</Table.Td>
            <Table.Td>
              <Group gap="xs" wrap="nowrap">
                <Button
                  type="button"
                  size="compact-sm"
                  variant="default"
                  aria-label={`Mở nháp #${v.id}`}
                  onClick={() => onOpen(v)}
                >
                  Mở
                </Button>
                <Button
                  type="button"
                  size="compact-sm"
                  variant="subtle"
                  color="danger"
                  aria-label={`Xoá nháp #${v.id}`}
                  onClick={() => onDelete(v)}
                >
                  Xoá
                </Button>
              </Group>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </DataTable>
  );
}
