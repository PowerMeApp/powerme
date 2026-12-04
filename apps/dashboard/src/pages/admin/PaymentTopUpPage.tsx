/**
 * T233 top-up page (`/admin/payments/top-ups/:id`), Admin only, one call (GET
 * /api/admin/v1/billing/top-ups/{id}): Thông tin (link to the customer page) · Lịch sử trạng thái
 * (`payment_status_events`) · Cổng thanh toán ("Kiểm tra lại" when the CSMS says
 * `recheck_eligible`, payment conflicts) · Hoá đơn VAT · Hoàn tiền · Bút toán. Display only.
 */
import { Anchor, Button, Group, Loader, Stack, Table } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import type { PaymentStatusEvent, PaymentTopUpDetail } from '@powerme/shared';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { usePaymentTopUpQuery, useRecheckTopUpMutation, type ApiError } from '../../core/api/api';
import {
  billingError,
  ERROR_KIND,
  EXCEPTION_KIND,
  recheckText,
  REFUND_KIND,
  vnd,
  when,
} from '../../features/billing/format';
import {
  ADJUSTMENT_REASON,
  CREDIT_TX,
  INVOICE_STATUS,
  REFUND_STATUS,
  TOP_UP_STATUS,
} from '../../features/customers/format';
import { CONFLICT_REASON, EVENT_SOURCE } from '../../features/payments/format';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { DetailTabs } from '../../ui/DetailTabs';
import { HistoryTable, type StateLabels } from '../../ui/HistoryTable';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';

const LIST = { label: 'Giao dịch thanh toán', to: '/admin/payments' };
type D = PaymentTopUpDetail;

function InfoList({ rows }: { rows: [string, ReactNode][] }) {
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

function Head({ cols }: { cols: string[] }) {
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

const signed = (n: number) => `${n > 0 ? '+' : ''}${vnd(n)}`;
/** Where a status change came from (VNPay IPN, Admin…), and who when a person did it. */
const sourceOf = (e: PaymentStatusEvent) => EVENT_SOURCE[e.source] ?? e.source;

export function PaymentTopUpPage() {
  const { id = '' } = useParams();
  return <TopUpDetail key={id} id={id} />;
}

function TopUpDetail({ id }: { id: string }) {
  const { currentData: d, error, isFetching } = usePaymentTopUpQuery(id);
  if (isFetching && !d) return <Loader size="sm" aria-label="Đang tải…" />;
  if ((error as ApiError | undefined)?.status === 404)
    return (
      <>
        <Breadcrumbs items={[LIST, { label: 'Không tìm thấy' }]} />
        <Notice tone="warn" role="alert">
          Không tìm thấy lần nạp này.
        </Notice>
        <Anchor component={Link} to="/admin/payments">
          ← Giao dịch thanh toán
        </Anchor>
      </>
    );
  if (error || !d) return <Notice tone="error">{billingError(error)}</Notice>;
  const t = d.top_up;
  const [label, tone] = TOP_UP_STATUS[t.status];
  return (
    <>
      <PageHeader
        crumbs={[LIST, { label: `Lần nạp #${t.top_up_id}` }]}
        title={`Lần nạp #${t.top_up_id}`}
        badges={<StatusBadge tone={tone}>{label}</StatusBadge>}
        subtitle={`${vnd(t.amount_vnd)} · ${t.driver.full_name} · ${t.gateway_reference}`}
      />
      <DetailTabs
        label="Thông tin lần nạp"
        tabs={[
          { value: 'info', label: 'Thông tin', content: <InfoTab d={d} /> },
          {
            value: 'history',
            label: 'Lịch sử trạng thái',
            content: (
              <HistoryTable
                label="Lịch sử trạng thái lần nạp"
                reasonLabel="Nguồn"
                labels={TOP_UP_STATUS as StateLabels}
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
          {
            value: 'gateway',
            label: 'Cổng thanh toán',
            count: d.payment_conflicts.filter((c) => !c.reviewed_at).length,
            content: <GatewayTab d={d} />,
          },
          { value: 'invoice', label: 'Hoá đơn VAT', content: <InvoiceTab d={d} /> },
          {
            value: 'refunds',
            label: 'Hoàn tiền',
            count: d.refunds.length,
            content: <RefundsTab d={d} />,
          },
          { value: 'ledger', label: 'Bút toán', content: <LedgerTab d={d} /> },
        ]}
      />
    </>
  );
}

function InfoTab({ d: { top_up: t } }: { d: D }) {
  return (
    <InfoList
      rows={[
        [
          'Tài xế',
          <span key="driver">
            <Anchor component={Link} to={`/admin/customers/${t.driver.driver_id}`}>
              {t.driver.full_name}
            </Anchor>
            <div className="muted small">
              {[t.driver.email, t.driver.phone_number].filter(Boolean).join(' · ')}
            </div>
          </span>,
        ],
        ['Số tiền nạp', vnd(t.amount_vnd)],
        [
          'Điểm đã dùng',
          t.points_redeemed > 0
            ? `${t.points_redeemed} điểm (giảm ${vnd(t.points_discount_vnd)})`
            : 'Không dùng điểm',
        ],
        ['Số tiền đã trả', vnd(t.amount_paid_vnd)],
        ['Mã tham chiếu (vnp_TxnRef)', t.gateway_reference],
        ['Mã giao dịch VNPay', t.gateway_transaction_no ?? '—'],
        ['Tạo lúc', when(t.created_at)],
        ['Hạn thanh toán', when(t.expires_at)],
        ['Hoàn tất lúc', when(t.completed_at)],
        ['Hoàn tiền lúc', when(t.refunded_at)],
        ['Hoàn tiền', t.refund_status ? REFUND_STATUS[t.refund_status] : '—'],
        [
          'Ngoại lệ',
          t.exception_kind
            ? `${EXCEPTION_KIND[t.exception_kind as keyof typeof EXCEPTION_KIND] ?? t.exception_kind}${
                t.exception_reviewed_at ? ` · đã xem ${when(t.exception_reviewed_at)}` : ''
              }`
            : '—',
        ],
        [
          'Trả muộn',
          t.late_payment
            ? `${vnd(t.late_payment.amount_vnd)} lúc ${when(t.late_payment.paid_at)} (GD ${t.late_payment.gateway_transaction_no})${
                t.late_payment.refunded_at ? ` · đã hoàn ${when(t.late_payment.refunded_at)}` : ''
              }`
            : '—',
        ],
      ]}
    />
  );
}

function GatewayTab({ d }: { d: D }) {
  const [recheck, { isLoading }] = useRecheckTopUpMutation();
  const [note, setNote] = useState<Note>(null);
  async function run() {
    setNote(null);
    const res = await recheck(d.top_up.top_up_id);
    setNote(
      'error' in res
        ? { tone: 'error', text: billingError(res.error) }
        : { tone: 'ok', text: recheckText(res.data) },
    );
  }
  return (
    <Stack gap="md">
      {d.recheck_eligible ? (
        <Group>
          <Button type="button" variant="light" loading={isLoading} onClick={() => void run()}>
            Kiểm tra lại với VNPay
          </Button>
        </Group>
      ) : (
        <p className="muted small">
          Lần nạp này không cần kiểm tra lại với VNPay (máy chủ quyết định theo trạng thái).
        </p>
      )}
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <h3 className="section-title" style={{ margin: 0 }}>
        Lần trả mâu thuẫn
      </h3>
      {d.payment_conflicts.length === 0 ? (
        <EmptyState>Không có lần trả mâu thuẫn.</EmptyState>
      ) : (
        <DataTable label="Lần trả mâu thuẫn" minWidth={760}>
          <Head cols={['Lúc trả', 'Mã giao dịch', 'Số tiền', 'Lý do', 'Nguồn', 'Xử lý']} />
          <Table.Tbody>
            {d.payment_conflicts.map((c) => (
              <Table.Tr key={c.id} data-tone={c.reviewed_at ? 'muted' : 'critical'}>
                <Table.Td className="nowrap">{when(c.paid_at)}</Table.Td>
                <Table.Td>{c.gateway_transaction_no}</Table.Td>
                <Table.Td className="nowrap">{vnd(c.amount_vnd)}</Table.Td>
                <Table.Td className="small">{CONFLICT_REASON[c.reason] ?? c.reason}</Table.Td>
                <Table.Td className="small">{EVENT_SOURCE[c.source] ?? c.source}</Table.Td>
                <Table.Td className="small">
                  {c.reviewed_at ? (
                    <>
                      Đã xử lý {when(c.reviewed_at)}
                      {c.review_note && <div className="muted small">{c.review_note}</div>}
                    </>
                  ) : (
                    <Anchor component={Link} to="/admin/billing?tab=conflicts">
                      Chờ xử lý ở Ngoại lệ thanh toán
                    </Anchor>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </Stack>
  );
}

function InvoiceTab({ d: { invoice: i } }: { d: D }) {
  if (!i) return <EmptyState>Lần nạp này chưa có hoá đơn VAT.</EmptyState>;
  return (
    <>
      <InfoList
        rows={[
          ['Trạng thái', INVOICE_STATUS[i.status] ?? i.status],
          ['Số hoá đơn', i.invoice_no ?? '—'],
          ['Tiền trước thuế', vnd(i.amount_vnd)],
          ['Thuế VAT', `${vnd(i.vat_amount_vnd)} (${i.vat_rate}%)`],
          ['Xuất lúc', when(i.issued_at)],
          ['Tạo lúc', when(i.created_at)],
          [
            'Lỗi gần nhất',
            i.last_error_kind || i.last_error_message
              ? `${i.last_error_kind ? `${ERROR_KIND[i.last_error_kind as keyof typeof ERROR_KIND] ?? i.last_error_kind}: ` : ''}${i.last_error_message ?? ''}`
              : '—',
          ],
        ]}
      />
      {i.adjustments.length > 0 && (
        <DataTable label="Hoá đơn điều chỉnh" minWidth={600}>
          <Head cols={['Tạo lúc', 'Số điều chỉnh', 'Số tiền', 'Trạng thái', 'Yêu cầu hoàn']} />
          <Table.Tbody>
            {i.adjustments.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td className="nowrap">{when(a.created_at)}</Table.Td>
                <Table.Td>{a.adjustment_no ?? '—'}</Table.Td>
                <Table.Td className="nowrap">{vnd(a.amount_vnd)}</Table.Td>
                <Table.Td>{INVOICE_STATUS[a.status] ?? a.status}</Table.Td>
                <Table.Td>{a.refund_id ? `#${a.refund_id}` : '—'}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}

function RefundsTab({ d }: { d: D }) {
  if (d.refunds.length === 0) return <EmptyState>Lần nạp này chưa có yêu cầu hoàn.</EmptyState>;
  return (
    <DataTable label="Hoàn tiền của lần nạp" minWidth={900}>
      <Head cols={['Tạo lúc', 'Loại', 'Số tiền', 'Trạng thái', 'Mã hoàn VNPay', 'Lịch sử']} />
      <Table.Tbody>
        {d.refunds.map((r) => (
          <Table.Tr key={r.refund_id} aria-label={`Hoàn tiền #${r.refund_id}`}>
            <Table.Td className="nowrap">{when(r.created_at)}</Table.Td>
            <Table.Td className="small">{REFUND_KIND[r.kind]}</Table.Td>
            <Table.Td className="nowrap">{vnd(r.amount_vnd)}</Table.Td>
            <Table.Td className="small">
              {REFUND_STATUS[r.status]}
              {r.failure_reason && <div className="muted small">{r.failure_reason}</div>}
            </Table.Td>
            <Table.Td>{r.gateway_refund_no ?? '—'}</Table.Td>
            <Table.Td className="small">
              {r.status_events.map((e, i) => (
                <div key={i}>
                  {when(e.at)}: {e.from_status ? `${REFUND_STATUS[e.from_status]} → ` : ''}
                  {REFUND_STATUS[e.to_status] ?? e.to_status} (
                  {[sourceOf(e), e.actor?.email].filter(Boolean).join(' · ')})
                </div>
              ))}
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </DataTable>
  );
}

function LedgerTab({ d }: { d: D }) {
  if (d.ledger_entries.length === 0)
    return <EmptyState>Lần nạp này chưa có bút toán nào.</EmptyState>;
  return (
    <DataTable label="Bút toán của lần nạp" minWidth={640}>
      <Head cols={['Thời điểm', 'Loại', 'Số tiền', 'Số dư sau']} />
      <Table.Tbody>
        {d.ledger_entries.map((e) => (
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
