/**
 * Pieces shared by the two payment detail pages (top-up #381, refund T233b): key/value list, table
 * head, signed money and the ledger rows table. Display only.
 */
import { Table } from '@mantine/core';
import type { ReactNode } from 'react';
import type { PaymentLedgerEntry, PaymentStatusEvent } from '@powerme/shared';
import { DataTable } from '../../ui/DataTable';
import { vnd, when } from '../billing/format';
import { ADJUSTMENT_REASON, CREDIT_TX } from '../customers/format';
import { EVENT_SOURCE } from './format';

export function InfoList({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="info-list">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Head({ cols }: { cols: string[] }) {
  return (
    <Table.Thead>
      <Table.Tr>
        {cols.map((c) => (
          <Table.Th key={c} scope="col">
            {c}
          </Table.Th>
        ))}
      </Table.Tr>
    </Table.Thead>
  );
}

export const signed = (n: number) => `${n > 0 ? '+' : ''}${vnd(n)}`;
/** Where a status change came from (VNPay IPN, Admin…). */
export const sourceOf = (e: PaymentStatusEvent) => EVENT_SOURCE[e.source] ?? e.source;

export function LedgerEntriesTable({
  label,
  entries,
}: {
  label: string;
  entries: PaymentLedgerEntry[];
}) {
  return (
    <DataTable label={label} minWidth={640}>
      <Head cols={['Thời điểm', 'Loại', 'Số tiền', 'Số dư sau']} />
      <Table.Tbody>
        {entries.map((e) => (
          <Table.Tr key={e.transaction_id} aria-label={`Bút toán #${e.transaction_id}`}>
            <Table.Td className="nowrap">{when(e.created_at)}</Table.Td>
            <Table.Td className="small">
              {CREDIT_TX[e.transaction_type] ?? e.transaction_type}
              {e.adjustment_reason && (
                <div className="muted small">
                  {ADJUSTMENT_REASON[e.adjustment_reason] ?? e.adjustment_reason}
                </div>
              )}
            </Table.Td>
            <Table.Td className="nowrap">{signed(e.amount_vnd)}</Table.Td>
            <Table.Td className="nowrap">{vnd(e.balance_after_vnd)}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </DataTable>
  );
}
