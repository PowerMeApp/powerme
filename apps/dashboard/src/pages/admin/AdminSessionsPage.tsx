import { gunLabel } from '../../features/chargePoints/connectorPolicy';
/**
 * "Phiên sạc" (admin, T151): search sessions by session id or driver email, open one read-only in a
 * side sheet and, when a csms_billed session was charged wrongly, give money back with a
 * compensating ledger entry (never editing the debit). Minimal by decision (01/12): no filters, no
 * CSV; the newest 50 matches.
 */
import { Button, Loader, Table, VisuallyHidden } from '@mantine/core';
import { useState } from 'react';
import type { AdminSessionItem } from '@powerme/shared';
import { useListAdminSessionsQuery } from '../../core/api/api';
import { useDebounced } from '../../core/search/search';
import { correctionError, PAYMENT_MODE } from '../../features/admin-sessions/format';
import { SessionSheet } from '../../features/admin-sessions/SessionSheet';
import { vnd, when } from '../../features/billing/format';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';

const dash = <span className="muted">—</span>;

function SessionRow({ s, onOpen }: { s: AdminSessionItem; onOpen: () => void }) {
  return (
    <Table.Tr aria-label={`Phiên ${s.id}`}>
      <Table.Td className="cell-title nowrap">#{s.id}</Table.Td>
      <Table.Td>{s.driver?.email ?? dash}</Table.Td>
      <Table.Td>
        {s.site_name ?? dash}
        <div className="muted small">
          {s.serial_number} · súng {gunLabel(s.connector_no)}
        </div>
      </Table.Td>
      <Table.Td className="nowrap">{when(s.started_at)}</Table.Td>
      <Table.Td className="nowrap">
        {s.energy_wh === null ? dash : `${(s.energy_wh / 1000).toLocaleString('vi-VN')} kWh`}
      </Table.Td>
      <Table.Td>{PAYMENT_MODE[s.payment_mode] ?? s.payment_mode}</Table.Td>
      <Table.Td>{s.status}</Table.Td>
      <Table.Td className="nowrap">{s.debit_vnd === null ? dash : vnd(s.debit_vnd)}</Table.Td>
      <Table.Td className="nowrap">{s.corrected_vnd ? vnd(s.corrected_vnd) : dash}</Table.Td>
      <Table.Td>
        <Button size="compact-sm" variant="default" onClick={onOpen}>
          Xem
        </Button>
      </Table.Td>
    </Table.Tr>
  );
}

export function AdminSessionsPage() {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const q = useDebounced(search);
  const { data, error, isLoading } = useListAdminSessionsQuery({ q });

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Phiên sạc' }]}
        title="Phiên sạc"
        subtitle="Tra phiên theo mã phiên hoặc email tài xế; trả lại tiền khi phiên bị trừ sai"
      />
      <FilterBar>
        <SearchInput
          label="Tìm phiên"
          value={search}
          placeholder="Mã phiên hoặc email tài xế"
          maxLength={254}
          onChange={setSearch}
        />
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{correctionError(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>{q.trim() ? 'Không có phiên nào khớp.' : 'Chưa có phiên nào.'}</EmptyState>
      ) : (
        <DataTable minWidth={1100}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Mã phiên</Table.Th>
              <Table.Th scope="col">Tài xế</Table.Th>
              <Table.Th scope="col">Trạm / trụ</Table.Th>
              <Table.Th scope="col">Bắt đầu</Table.Th>
              <Table.Th scope="col">Điện năng</Table.Th>
              <Table.Th scope="col">Thanh toán</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Đã trừ</Table.Th>
              <Table.Th scope="col">Đã sửa</Table.Th>
              <Table.Th scope="col">
                <VisuallyHidden>Thao tác</VisuallyHidden>
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((s) => (
              <SessionRow key={s.id} s={s} onOpen={() => setOpen(s.id)} />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {open && <SessionSheet sessionId={open} onClose={() => setOpen(null)} />}
    </>
  );
}
