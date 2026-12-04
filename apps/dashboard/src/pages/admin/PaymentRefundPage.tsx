/**
 * T233b refund page (`/admin/payments/refunds/:id`), Admin only, one call (GET
 * /api/admin/v1/billing/refunds/{id}): Thông tin (links to the top-up, the customer page and, for an
 * account closure, the other refunds of the same closure) · Lịch sử trạng thái · Hoá đơn điều chỉnh ·
 * Bút toán. The record buttons reuse the Billing Exceptions dialogs and show only what the CSMS
 * allows (`actions`); each mutation invalidates 'Billing', so the page reloads. Display only.
 */
import { Anchor, Button, Group, Loader, Stack, Table } from '@mantine/core';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { PaymentRefundDetail } from '@powerme/shared';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { usePaymentRefundQuery, type ApiError } from '../../core/api/api';
import {
  ConfirmRefundSheet,
  FailRefundSheet,
  RedoRefundSheet,
} from '../../features/billing/BillingSheets';
import { billingError, ERROR_KIND, REFUND_KIND, vnd, when } from '../../features/billing/format';
import { INVOICE_STATUS, REFUND_STATUS, TOP_UP_STATUS } from '../../features/customers/format';
import { Head, InfoList, LedgerEntriesTable, sourceOf } from '../../features/payments/detail';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { DetailTabs } from '../../ui/DetailTabs';
import { HistoryTable, type StateLabels } from '../../ui/HistoryTable';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';
import type { Tone } from '../../ui/tones';

const LIST = { label: 'Giao dịch thanh toán', to: '/admin/payments?tab=refunds' };
type D = PaymentRefundDetail;
type Sheet = 'confirm' | 'fail' | 'redo' | null;

const STATUS_TONE: Record<string, Tone> = { requested: 'minor', done: 'ok', failed: 'critical' };
const REFUND_LABELS: StateLabels = Object.fromEntries(
  Object.entries(REFUND_STATUS).map(([k, v]) => [k, [v, STATUS_TONE[k] ?? '']]),
);

export function PaymentRefundPage() {
  const { id = '' } = useParams();
  return <RefundDetail key={id} id={id} />;
}

function RefundDetail({ id }: { id: string }) {
  const { currentData: d, error, isFetching } = usePaymentRefundQuery(id);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [note, setNote] = useState<Note>(null);
  if (isFetching && !d) return <Loader size="sm" aria-label="Đang tải…" />;
  if ((error as ApiError | undefined)?.status === 404)
    return (
      <>
        <Breadcrumbs items={[LIST, { label: 'Không tìm thấy' }]} />
        <Notice tone="warn" role="alert">
          Không tìm thấy yêu cầu hoàn tiền này.
        </Notice>
        <Anchor component={Link} to={LIST.to}>
          ← Giao dịch thanh toán
        </Anchor>
      </>
    );
  if (error || !d) return <Notice tone="error">{billingError(error)}</Notice>;
  const r = d.refund;
  const done = (text: string) => {
    setSheet(null);
    setNote({ tone: 'ok', text });
  };
  const cancel = () => setSheet(null);
  return (
    <>
      <PageHeader
        crumbs={[LIST, { label: `Hoàn tiền #${r.refund_id}` }]}
        title={`Hoàn tiền #${r.refund_id}`}
        badges={
          <StatusBadge tone={STATUS_TONE[r.status] ?? ''}>{REFUND_STATUS[r.status]}</StatusBadge>
        }
        subtitle={`${REFUND_KIND[r.kind]} · ${vnd(r.amount_vnd)} · ${r.driver.full_name}`}
      />
      {(d.actions.confirm || d.actions.fail || d.actions.redo) && (
        <Group mb="md">
          {d.actions.confirm && (
            <Button type="button" onClick={() => setSheet('confirm')}>
              Xác nhận đã hoàn
            </Button>
          )}
          {d.actions.fail && (
            <Button type="button" variant="light" color="red" onClick={() => setSheet('fail')}>
              Đánh dấu thất bại
            </Button>
          )}
          {d.actions.redo && (
            <Button type="button" variant="light" onClick={() => setSheet('redo')}>
              Làm lại
            </Button>
          )}
        </Group>
      )}
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <DetailTabs
        label="Thông tin hoàn tiền"
        tabs={[
          { value: 'info', label: 'Thông tin', content: <InfoTab d={d} /> },
          {
            value: 'history',
            label: 'Lịch sử trạng thái',
            content: (
              <HistoryTable
                label="Lịch sử trạng thái hoàn tiền"
                reasonLabel="Nguồn"
                labels={REFUND_LABELS}
                rows={d.status_events.map((e, i) => ({
                  id: String(i),
                  at: e.at,
                  from: e.from_status,
                  to: e.to_status,
                  actor: e.actor?.email ?? null,
                  reason: sourceOf(e),
                }))}
              />
            ),
          },
          { value: 'adjustment', label: 'Hoá đơn điều chỉnh', content: <AdjustmentTab d={d} /> },
          {
            value: 'ledger',
            label: 'Bút toán',
            count: d.ledger_entries.length,
            content: <LedgerTab d={d} />,
          },
        ]}
      />
      {sheet === 'confirm' && <ConfirmRefundSheet item={r} onDone={done} onCancel={cancel} />}
      {sheet === 'fail' && <FailRefundSheet item={r} onDone={done} onCancel={cancel} />}
      {sheet === 'redo' && <RedoRefundSheet item={r} onDone={done} onCancel={cancel} />}
    </>
  );
}

function InfoTab({ d }: { d: D }) {
  const r = d.refund;
  const t = d.top_up;
  return (
    <Stack gap="md">
      <InfoList
        rows={[
          [
            'Tài xế',
            <span key="driver">
              <Anchor component={Link} to={`/admin/customers/${r.driver.driver_id}`}>
                {r.driver.full_name}
              </Anchor>
              <div className="muted small">
                {[r.driver.email, r.driver.phone_number].filter(Boolean).join(' · ')}
              </div>
            </span>,
          ],
          ['Loại', REFUND_KIND[r.kind]],
          ['Số tiền hoàn', vnd(r.amount_vnd)],
          ['Trạng thái', REFUND_STATUS[r.status]],
          ['Người yêu cầu', d.requester?.email ?? 'Hệ thống (đóng tài khoản)'],
          ['Tạo lúc', when(r.created_at)],
          ['Hoàn xong lúc', when(r.completed_at)],
          ['Mã hoàn trên cổng', r.gateway_refund_no ?? '—'],
          ['Lý do thất bại', r.failure_reason ?? '—'],
          [
            'Lần nạp gốc',
            <span key="top-up">
              <Anchor component={Link} to={`/admin/payments/top-ups/${t.top_up_id}`}>
                #{t.top_up_id}
              </Anchor>{' '}
              · {vnd(t.amount_vnd)} · {TOP_UP_STATUS[t.status][0]}
              <div className="muted small">
                {[t.gateway_reference, t.gateway_transaction_no && `GD ${t.gateway_transaction_no}`]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </span>,
          ],
          ['Mã giao dịch cần hoàn', r.gateway_transaction_no ?? '—'],
        ]}
      />
      {d.closure && (
        <>
          <h3 className="section-title" style={{ margin: 0 }}>
            Đợt đóng tài khoản {d.closure.closure_ref}
          </h3>
          <p className="muted small" style={{ margin: 0 }}>
            Tài xế tự đóng tài khoản lúc {when(d.closure.closed_at)}; số dư được chia thành{' '}
            {d.closure.refunds.length} yêu cầu hoàn theo các lần nạp.{' '}
            {d.closure.closure_refunded_at
              ? `Đã hoàn hết lúc ${when(d.closure.closure_refunded_at)}.`
              : 'Chưa hoàn hết.'}
          </p>
          <DataTable label="Hoàn tiền cùng đợt đóng" minWidth={520}>
            <Head cols={['Hoàn tiền', 'Lần nạp', 'Số tiền', 'Trạng thái']} />
            <Table.Tbody>
              {d.closure.refunds.map((x) => (
                <Table.Tr key={x.refund_id} aria-label={`Hoàn tiền cùng đợt #${x.refund_id}`}>
                  <Table.Td>
                    {x.refund_id === r.refund_id ? (
                      `#${x.refund_id} (đang xem)`
                    ) : (
                      <Anchor component={Link} to={`/admin/payments/refunds/${x.refund_id}`}>
                        #{x.refund_id}
                      </Anchor>
                    )}
                  </Table.Td>
                  <Table.Td>#{x.top_up_id}</Table.Td>
                  <Table.Td className="nowrap">{vnd(x.amount_vnd)}</Table.Td>
                  <Table.Td>{REFUND_STATUS[x.status]}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </DataTable>
        </>
      )}
    </Stack>
  );
}

function AdjustmentTab({ d: { invoice_adjustment: a } }: { d: D }) {
  if (!a)
    return (
      <EmptyState>
        Chưa có hoá đơn điều chỉnh (chỉ tạo khi hoàn xong và lần nạp có hoá đơn VAT).
      </EmptyState>
    );
  return (
    <InfoList
      rows={[
        ['Hoá đơn gốc', a.invoice_no ?? '—'],
        ['Số điều chỉnh', a.adjustment_no ?? '—'],
        ['Mã của nhà cung cấp', a.provider_adjustment_no ?? '—'],
        ['Số tiền', vnd(a.amount_vnd)],
        ['Trạng thái', INVOICE_STATUS[a.status] ?? a.status],
        ['Tạo lúc', when(a.created_at)],
        ['Xuất lúc', when(a.issued_at)],
        [
          'Lỗi gần nhất',
          a.last_error_kind || a.last_error_message
            ? `${a.last_error_kind ? `${ERROR_KIND[a.last_error_kind as keyof typeof ERROR_KIND] ?? a.last_error_kind}: ` : ''}${a.last_error_message ?? ''}`
            : '—',
        ],
      ]}
    />
  );
}

function LedgerTab({ d }: { d: D }) {
  return (
    <Stack gap="sm">
      {d.ledger_note && <Notice tone="info">{d.ledger_note}</Notice>}
      {d.ledger_entries.length > 0 ? (
        <LedgerEntriesTable label="Bút toán của yêu cầu hoàn" entries={d.ledger_entries} />
      ) : (
        !d.ledger_note && <EmptyState>Không có bút toán nào.</EmptyState>
      )}
    </Stack>
  );
}
