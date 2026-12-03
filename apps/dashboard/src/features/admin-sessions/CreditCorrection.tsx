/**
 * "Sửa số tiền phiên" (admin, T151), shown on the "Thanh toán" tab of the session page (T223): the
 * list of corrections and the form. The form gets one Idempotency-Key when it opens; a double click or a
 * retry after an error resends the same key, so the CSMS writes the correction once. A confirmation
 * names the amount and the driver before anything is sent.
 */
import { Button, Group, Stack, Table } from '@mantine/core';
import { useState } from 'react';
import type {
  CorrectionBlockedReason,
  CreditCorrection,
  CreditCorrectionResult,
} from '@powerme/shared';
import { useCorrectSessionCreditMutation } from '../../core/api/api';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import { Notice } from '../../ui/Notice';
import { DataTable } from '../../ui/DataTable';
import { vnd, when } from '../billing/format';
import {
  BLOCKED,
  NOTE_MAX,
  correctionError,
  validateCorrection,
  type CorrectionErrors,
  type CorrectionForm,
} from './format';

/** What the correction form needs of a session (Admin detail, T151). */
export interface CorrectableSession {
  id: string;
  correctable_vnd: number;
  correction_blocked_reason: CorrectionBlockedReason | null;
  driver?: { email: string | null } | null;
}

/** The amount corrections of a session, newest last as the CSMS returns them. */
export function Corrections({ items }: { items: CreditCorrection[] }) {
  if (!items.length) return <p className="muted">Chưa có lần sửa nào.</p>;
  return (
    <DataTable label="Các lần sửa" minWidth={640} maxHeight="none">
      <Table.Thead>
        <Table.Tr>
          <Table.Th scope="col">Thời gian · người ghi</Table.Th>
          <Table.Th scope="col">Số tiền</Table.Th>
          <Table.Th scope="col" title="Điểm đã trừ / điểm không trừ được">
            Điểm trừ / thiếu
          </Table.Th>
          <Table.Th scope="col" style={{ minWidth: 260 }}>
            Ghi chú
          </Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {items.map((c) => (
          <Table.Tr key={c.id}>
            <Table.Td className="nowrap">
              {when(c.created_at)}
              <div className="muted small">{c.created_by.email}</div>
            </Table.Td>
            <Table.Td className="nowrap">{vnd(c.amount_vnd)}</Table.Td>
            <Table.Td className="nowrap">
              {c.points_reversed} / {c.points_not_reversed}
            </Table.Td>
            <Table.Td>{c.note}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </DataTable>
  );
}

function ResultNote({ r }: { r: CreditCorrectionResult }) {
  return (
    <>
      <Notice tone="ok">
        Đã trả lại {vnd(r.amount_vnd)}, số dư ví sau bù {vnd(r.balance_after_vnd)}. Đã trừ{' '}
        {r.points_reversed} điểm.
      </Notice>
      {r.points_not_reversed > 0 && (
        <Notice tone="warn">
          {r.points_not_reversed} điểm của phiên không trừ được vì tài xế không còn đủ điểm (đã bỏ
          qua, điểm không bị âm).
        </Notice>
      )}
    </>
  );
}

function CorrectionFormView({
  s,
  onDone,
  onCancel,
}: {
  s: CorrectableSession;
  onDone: (r: CreditCorrectionResult) => void;
  onCancel: () => void;
}) {
  const [correct, { isLoading }] = useCorrectSessionCreditMutation();
  // One key per opened form: retries and double clicks reuse it.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [v, setV] = useState<CorrectionForm>({ amount: '', note: '' });
  const [errors, setErrors] = useState<CorrectionErrors>({});
  const [confirming, setConfirming] = useState<{ amountVnd: number; note: string } | null>(null);
  const [server, setServer] = useState<string>();

  function next() {
    setServer(undefined);
    const r = validateCorrection(v, s.correctable_vnd);
    setErrors(r.errors);
    if (!Object.keys(r.errors).length) setConfirming({ amountVnd: r.amountVnd, note: r.note });
  }

  async function send() {
    if (!confirming || isLoading) return;
    const res = await correct({
      sessionId: s.id,
      idempotencyKey,
      amount_vnd: confirming.amountVnd,
      note: confirming.note,
    });
    setConfirming(null);
    if ('error' in res) return setServer(correctionError(res.error));
    onDone(res.data);
  }

  return (
    <Stack component="section" aria-label="Sửa số tiền phiên" gap="sm">
      <Field label={`Số tiền trả lại (tối đa ${vnd(s.correctable_vnd)})`} error={errors.amount}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            inputMode="numeric"
            value={v.amount}
            onChange={(e) => setV({ ...v, amount: e.currentTarget.value })}
          />
        )}
      </Field>
      <Field label="Ghi chú (lý do sửa)" error={errors.note}>
        {(a11y) => (
          <textarea
            {...a11y}
            className="input"
            rows={3}
            maxLength={NOTE_MAX + 50}
            value={v.note}
            onChange={(e) => setV({ ...v, note: e.currentTarget.value })}
          />
        )}
      </Field>
      <FieldError message={server} />
      <Group justify="flex-end" gap="sm">
        <Button variant="subtle" color="slate" disabled={isLoading} onClick={onCancel}>
          Huỷ
        </Button>
        <Button disabled={isLoading} onClick={next}>
          Tiếp tục
        </Button>
      </Group>
      {confirming && (
        <ConfirmDialog
          title="Xác nhận sửa số tiền phiên"
          confirmLabel="Trả lại tiền"
          busy={isLoading}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void send()}
        >
          <p>
            Trả lại <strong>{vnd(confirming.amountVnd)}</strong> vào Charging Credit của{' '}
            <strong>{s.driver?.email ?? '—'}</strong> cho phiên #{s.id}.
          </p>
          <p className="muted small">
            Ghi một bút toán bù, không sửa dòng đã trừ. Điểm đã tích của phiên bị trừ theo tỉ lệ.
          </p>
        </ConfirmDialog>
      )}
    </Stack>
  );
}

/** "Sửa số tiền phiên" (Admin): the button, the form and the result of the last correction. */
export function CreditCorrectionPanel({ s }: { s: CorrectableSession }) {
  const [editing, setEditing] = useState(false);
  const [result, setResult] = useState<CreditCorrectionResult | null>(null);
  return (
    <Stack gap="sm">
      {result && <ResultNote r={result} />}
      {editing ? (
        <CorrectionFormView
          s={s}
          onCancel={() => setEditing(false)}
          onDone={(r) => {
            setEditing(false);
            setResult(r);
          }}
        />
      ) : (
        <Group gap="sm">
          <Button
            disabled={s.correctable_vnd <= 0}
            onClick={() => {
              setResult(null);
              setEditing(true);
            }}
          >
            Sửa số tiền phiên
          </Button>
          {s.correction_blocked_reason && (
            <span className="muted small">{BLOCKED[s.correction_blocked_reason]}</span>
          )}
        </Group>
      )}
    </Stack>
  );
}
