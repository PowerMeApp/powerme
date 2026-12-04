import { gunLabel } from '../chargePoints/connectorPolicy';
/**
 * "Phiên sạc" (admin, T151): read-only session detail in a side sheet, the list of corrections and
 * the "Sửa số tiền phiên" form. The form gets one Idempotency-Key when it opens; a double click or a
 * retry after an error resends the same key, so the CSMS writes the correction once. A confirmation
 * names the amount and the driver before anything is sent.
 */
import { Anchor, Button, Group, Loader, Stack, Table } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { AdminSessionDetail, CreditCorrectionResult } from '@powerme/shared';
import { useCorrectSessionCreditMutation, useGetAdminSessionQuery } from '../../core/api/api';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import { Notice } from '../../ui/Notice';
import { Sheet } from '../../ui/Sheet';
import { vnd, when } from '../billing/format';
import {
  BLOCKED,
  NOTE_MAX,
  PAYMENT_MODE,
  correctionError,
  validateCorrection,
  type CorrectionErrors,
  type CorrectionForm,
} from './format';

const kwh = (wh: number | null) =>
  wh === null ? '—' : `${(wh / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 3 })} kWh`;

function Info({ s }: { s: AdminSessionDetail }) {
  const rows: [string, ReactNode][] = [
    [
      'Tài xế',
      s.driver ? (
        <Anchor key="driver" component={Link} to={`/admin/customers/${s.driver.id}`}>
          {s.driver.email ?? `#${s.driver.id}`}
        </Anchor>
      ) : (
        '—'
      ),
    ],
    ['Trạm / trụ', `${s.site_name ?? '—'} · ${s.serial_number} súng ${gunLabel(s.connector_no)}`],
    ['Bắt đầu – kết thúc', `${when(s.started_at)} – ${when(s.ended_at)}`],
    ['Điện năng', kwh(s.energy_wh)],
    ['Thanh toán', PAYMENT_MODE[s.payment_mode] ?? s.payment_mode],
    ['Trạng thái', s.status],
    ['Đã trừ', s.debit_vnd === null ? '—' : vnd(s.debit_vnd)],
    ['Đã sửa', vnd(s.corrected_vnd)],
    ['Còn sửa được', vnd(s.correctable_vnd)],
    ['Điểm đã tích', s.points_earned === null ? '—' : String(s.points_earned)],
  ];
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

function Corrections({ s }: { s: AdminSessionDetail }) {
  if (!s.corrections.length) return <p className="muted">Chưa có lần sửa nào.</p>;
  return (
    <Table aria-label="Các lần sửa" verticalSpacing="xs">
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
        {s.corrections.map((c) => (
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
    </Table>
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
  s: AdminSessionDetail;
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

export function SessionSheet({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const { data, error, isLoading } = useGetAdminSessionQuery(sessionId);
  const [editing, setEditing] = useState(false);
  const [result, setResult] = useState<CreditCorrectionResult | null>(null);

  return (
    <Sheet title={`Phiên #${sessionId}`} onClose={onClose} size={820}>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{correctionError(error)}</Notice>
      ) : data ? (
        <Stack gap="md">
          <Info s={data} />
          {result && <ResultNote r={result} />}
          {editing ? (
            <CorrectionFormView
              s={data}
              onCancel={() => setEditing(false)}
              onDone={(r) => {
                setEditing(false);
                setResult(r);
              }}
            />
          ) : (
            <Group gap="sm">
              <Button
                disabled={data.correctable_vnd <= 0}
                onClick={() => {
                  setResult(null);
                  setEditing(true);
                }}
              >
                Sửa số tiền phiên
              </Button>
              {data.correction_blocked_reason && (
                <span className="muted small">{BLOCKED[data.correction_blocked_reason]}</span>
              )}
            </Group>
          )}
          <h3 className="tile-title">Các lần sửa</h3>
          <Corrections s={data} />
        </Stack>
      ) : null}
      <Group justify="flex-end" mt="md">
        <Button variant="default" onClick={onClose}>
          Đóng
        </Button>
      </Group>
    </Sheet>
  );
}
