/**
 * T233 Billing Exceptions tab "Điều chỉnh credit chờ duyệt": adjustments above the threshold
 * (GET /api/admin/v1/credit-adjustments?status=pending_approval, paged by the CSMS, newest first).
 * "Duyệt" posts the adjustment; "Từ chối" needs a note. "Duyệt" shows for the creator too: the
 * CSMS refuses self-approval (409 `self_approval_forbidden`) and the dialog says why.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Anchor, Button, Group, Loader, Table } from '@mantine/core';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import type { CreditAdjustment } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import {
  useApproveCreditAdjustmentMutation,
  useCreditAdjustmentsQuery,
  useRejectCreditAdjustmentMutation,
} from '../../core/api/api';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { Notice } from '../../ui/Notice';
import { Pager } from '../../ui/Pager';
import { vnd, when } from '../billing/format';
import { serverPage } from '../payments/format';
import { MANUAL_REASON, adjustmentError, rejectSchema, signedVnd, type RejectForm } from './format';

export const PENDING_PAGE_SIZE = 20;
/** First page of the pending list: the Billing Exceptions tab count reads the same cache entry. */
export const PENDING_QUERY = {
  status: 'pending_approval',
  page: 1,
  page_size: PENDING_PAGE_SIZE,
} as const;

type Done = (text: string) => void;

export function PendingAdjustments({ onDone }: { onDone: Done }) {
  const [page, setPage] = useState(1);
  const { data, error, isLoading } = useCreditAdjustmentsQuery(
    { ...PENDING_QUERY, page },
    { pollingInterval: 30_000, skipPollingIfUnfocused: true },
  );
  const [sheet, setSheet] = useState<{ kind: 'approve' | 'reject'; item: CreditAdjustment } | null>(
    null,
  );
  const done = (text: string) => {
    setSheet(null);
    onDone(text);
  };

  if (isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error && !data) return <Notice tone="error">{adjustmentError(error)}</Notice>;
  if (!data) return null;
  const pager = serverPage(data);
  return (
    <>
      <p className="muted small">
        Điều chỉnh vượt ngưỡng chờ một Admin khác (không phải người tạo) duyệt trước khi ghi sổ.
        Người tạo có thể tự từ chối để huỷ yêu cầu.
      </p>
      {data.items.length === 0 ? (
        <EmptyState>Không có điều chỉnh nào chờ duyệt.</EmptyState>
      ) : (
        <DataTable
          minWidth={900}
          label="Điều chỉnh credit chờ duyệt"
          footer={pager.pages > 1 ? <Pager {...pager} onPage={setPage} /> : undefined}
        >
          <Table.Thead>
            <Table.Tr>
              {['Khách hàng', 'Số tiền', 'Lý do', 'Ghi chú', 'Người tạo', 'Thời điểm', 'Xử lý'].map(
                (h) => (
                  <Table.Th key={h} scope="col">
                    {h}
                  </Table.Th>
                ),
              )}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((a) => (
              <Table.Tr
                key={a.id}
                data-tone="major"
                aria-label={`Điều chỉnh #${a.id} của ${a.driver.full_name}`}
              >
                <Table.Td>
                  <Anchor component={Link} to={`/admin/customers/${a.driver.id}`}>
                    {a.driver.full_name}
                  </Anchor>
                  <div className="muted small">{a.driver.email}</div>
                </Table.Td>
                <Table.Td className="nowrap">{signedVnd(a.amount_vnd)}</Table.Td>
                <Table.Td className="small">{MANUAL_REASON[a.reason_code]}</Table.Td>
                <Table.Td className="small" style={{ minWidth: 220 }}>
                  {a.note}
                </Table.Td>
                <Table.Td className="small">{a.created_by.email}</Table.Td>
                <Table.Td className="nowrap">{when(a.created_at)}</Table.Td>
                <Table.Td>
                  <Group gap={6} wrap="nowrap">
                    <Button
                      type="button"
                      size="compact-sm"
                      variant="light"
                      onClick={() => setSheet({ kind: 'approve', item: a })}
                    >
                      Duyệt
                    </Button>
                    <Button
                      type="button"
                      size="compact-sm"
                      variant="default"
                      onClick={() => setSheet({ kind: 'reject', item: a })}
                    >
                      Từ chối
                    </Button>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {sheet?.kind === 'approve' && (
        <ApproveDialog item={sheet.item} onDone={done} onCancel={() => setSheet(null)} />
      )}
      {sheet?.kind === 'reject' && (
        <RejectDialog item={sheet.item} onDone={done} onCancel={() => setSheet(null)} />
      )}
    </>
  );
}

function ApproveDialog({
  item,
  onDone,
  onCancel,
}: {
  item: CreditAdjustment;
  onDone: Done;
  onCancel: () => void;
}) {
  const [approve, { isLoading }] = useApproveCreditAdjustmentMutation();
  const [error, setError] = useState<string | null>(null);
  async function confirm() {
    setError(null);
    const res = await approve(item.id);
    if ('error' in res) return setError(adjustmentError(res.error));
    onDone(
      `Đã duyệt và ghi sổ ${signedVnd(res.data.amount_vnd)} cho ${res.data.driver.email}${
        res.data.balance_after_vnd === null
          ? ''
          : `, số dư sau điều chỉnh ${vnd(res.data.balance_after_vnd)}`
      }.`,
    );
  }
  return (
    <ConfirmDialog
      title={`Duyệt điều chỉnh #${item.id}`}
      confirmLabel="Duyệt và ghi sổ"
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void confirm()}
    >
      <p>
        Ghi <strong>{signedVnd(item.amount_vnd)}</strong> vào Charging Credit của{' '}
        <strong>{item.driver.email}</strong> ({MANUAL_REASON[item.reason_code]}).
      </p>
      <p className="muted small">
        Ghi chú: {item.note} · Tạo bởi {item.created_by.email}
      </p>
      <FieldError message={error ?? undefined} />
    </ConfirmDialog>
  );
}

function RejectDialog({
  item,
  onDone,
  onCancel,
}: {
  item: CreditAdjustment;
  onDone: Done;
  onCancel: () => void;
}) {
  const [reject, { isLoading }] = useRejectCreditAdjustmentMutation();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RejectForm>({
    resolver: zodResolver(rejectSchema),
    mode: 'onTouched',
    defaultValues: { note: '' },
  });
  async function onValid(v: RejectForm) {
    const res = await reject({ id: item.id, note: v.note.trim() });
    if ('error' in res)
      return setError('root.server', { type: 'server', message: adjustmentError(res.error) });
    onDone(`Đã từ chối điều chỉnh #${item.id} của ${item.driver.email}.`);
  }
  return (
    <ConfirmDialog
      title={`Từ chối điều chỉnh #${item.id}`}
      danger
      confirmLabel="Từ chối"
      busy={isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      <p>
        Không ghi sổ <strong>{signedVnd(item.amount_vnd)}</strong> cho{' '}
        <strong>{item.driver.email}</strong>.
      </p>
      <Field label="Lý do từ chối (bắt buộc)" error={errors.note?.message}>
        {(a11y) => (
          <textarea {...a11y} {...register('note')} className="input" rows={3} maxLength={500} />
        )}
      </Field>
      <FieldError message={errors.root?.server?.message} />
    </ConfirmDialog>
  );
}
