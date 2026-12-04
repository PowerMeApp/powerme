/**
 * The Operator's decision on a session (UC-OPS-05, F-12, STM-1 #17): assign an unattributed session
 * to a driver (then billed), close it without billing, or resolve a session in review. Used by
 * screen 23 and by the session page (T223). Every decision needs a note; the CSMS logs the staff
 * user as actor.
 */
import { NativeSelect, Textarea } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import {
  useAssignSessionMutation,
  useAssignmentOptionsQuery,
  useCloseSessionMutation,
  useResolveSessionMutation,
  type ApiError,
} from '../../core/api/api';
import { Notice } from '../../ui/Notice';
import { SearchPicker } from '../../ui/SearchPicker';
import { kwh, sessionError } from './format';

/** What the dialog shows of the session. */
export interface DecisionSession {
  session_id: string;
  transaction_no: number;
  site_name: string;
  charge_point_serial: string;
  connector_no: number;
  id_tag: string;
  energy_wh: number | null;
}

/** Close reasons (service: a-z, 0-9, _). */
const CLOSE_REASONS: readonly [string, string][] = [
  ['owner_unknown', 'Không xác định được chủ thẻ'],
  ['free_vend_ok', 'Thẻ sạc miễn phí hợp lệ, không tính tiền'],
  ['test_session', 'Phiên thử nghiệm / bảo trì'],
  ['other', 'Lý do khác (ghi trong ghi chú)'],
];
/** Review verdicts (service: a-z, 0-9, _). */
const RESOLUTIONS: readonly [string, string][] = [
  ['meter_confirmed', 'Đã đối chiếu công tơ, số đo đúng'],
  ['station_data_accepted', 'Chấp nhận số liệu trụ gửi'],
  ['other', 'Kết luận khác (ghi trong ghi chú)'],
];

/** Settlement result after a decision, in words (the raw value is the CSMS job state). */
const SETTLEMENT: Record<string, string> = {
  posted: 'đã trừ tiền',
  pending: 'đang chờ',
  ineligible: 'không đủ điều kiện trừ tiền',
};

export type Decision = { kind: 'assign' | 'close' | 'resolve'; s: DecisionSession };

export function DecisionDialog({
  decision,
  onDone,
  onCancel,
}: {
  decision: Decision;
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const [assign, a] = useAssignSessionMutation();
  const [close, c] = useCloseSessionMutation();
  const [resolve, r] = useResolveSessionMutation();
  const busy = a.isLoading || c.isLoading || r.isLoading;
  const [driver, setDriver] = useState<{ id: string; full_name: string; email: string } | null>(
    null,
  );
  const [search, setSearch] = useState('');
  const [query] = useDebouncedValue(search.trim(), 300);
  const skipSearch = decision.kind !== 'assign' || query.length < 2 || query !== search.trim();
  const options = useAssignmentOptionsQuery(
    { id: decision.s.session_id, query },
    { skip: skipSearch, refetchOnMountOrArgChange: true },
  );
  const amount =
    options.isFetching || options.isError ? null : (options.currentData?.amount_vnd ?? null);
  const [code, setCode] = useState(
    decision.kind === 'close' ? CLOSE_REASONS[0]![0] : RESOLUTIONS[0]![0],
  );
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { s } = decision;
  // Same number as the session list and page (#id); the OCPP transaction number is "Mã GD".
  const no = `#${s.session_id}`;

  async function submit() {
    const text = note.trim();
    if (decision.kind === 'assign' && (!driver || amount === null)) return;
    if (!text || text.length > 500) return setError('Ghi chú bắt buộc, tối đa 500 ký tự');
    setError(null);
    const id = s.session_id;
    const res =
      decision.kind === 'assign'
        ? await assign({ id, driver_id: driver!.id, expected_amount_vnd: amount!, note: text })
        : decision.kind === 'close'
          ? await close({ id, reason: code, note: text })
          : await resolve({ id, resolution: code, note: text });
    if ('error' in res) {
      if (
        decision.kind === 'assign' &&
        (res.error as Partial<ApiError>).code === 'assignment_amount_changed'
      ) {
        setDriver(null);
        void options.refetch();
      }
      return setError(sessionError(res.error));
    }
    const settled = res.data.settlement
      ? ` · quyết toán: ${SETTLEMENT[res.data.settlement] ?? res.data.settlement}`
      : '';
    onDone(
      decision.kind === 'assign'
        ? `Đã gán phiên ${no} cho tài xế ${driver?.full_name}${settled}`
        : decision.kind === 'close'
          ? `Đã đóng phiên ${no}, không tính tiền`
          : `Phiên ${no} đã chốt đối soát${settled}`,
    );
  }

  const title =
    decision.kind === 'assign'
      ? `Gán phiên ${no} cho tài xế`
      : decision.kind === 'close'
        ? `Đóng phiên ${no} không tính tiền`
        : `Chốt đối soát phiên ${no}`;
  return (
    <ConfirmDialog
      title={title}
      confirmLabel={
        decision.kind === 'assign'
          ? 'Gán và tính tiền'
          : decision.kind === 'close'
            ? 'Đóng phiên'
            : 'Chốt đối soát'
      }
      busy={busy}
      disabled={decision.kind === 'assign' && (!driver || amount === null)}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      <p className="muted small">
        {s.site_name} · {s.charge_point_serial} · Súng {s.connector_no} · {s.id_tag} ·{' '}
        {kwh(s.energy_wh)}
      </p>
      <p>
        {decision.kind === 'assign'
          ? 'Phiên chuyển sang tính tiền, trừ vào tín dụng sạc của tài xế. Không hoàn tác được.'
          : decision.kind === 'close'
            ? 'Phiên giữ không tính tiền và rời hàng đợi; quyết định được ghi lại.'
            : 'Chốt số đo dùng để tính tiền. Phiên đã kết thúc sẽ được trừ tiền vào tài khoản tài xế.'}
      </p>
      {decision.kind === 'assign' ? (
        <>
          <SearchPicker
            label="Tài xế"
            value={driver}
            onChange={setDriver}
            query={search}
            onQuery={setSearch}
            results={{
              items: skipSearch || options.isFetching ? undefined : options.currentData?.items,
              loading: !skipSearch && options.isFetching,
              error: options.isError ? sessionError(options.error) : undefined,
            }}
            itemKey={(item) => item.id}
            renderItem={(item) => (
              <>
                <b>{item.full_name}</b> · {item.email}
              </>
            )}
            placeholder="Email / SĐT / biển số / UID đầy đủ, hoặc một phần họ tên (ít nhất 2 ký tự)"
            emptyText="Không tìm thấy tài xế đủ điều kiện. Email / SĐT phải nhập chính xác."
            resultsLabel="Kết quả tìm tài xế"
            maxLength={254}
          />
          {driver && (
            <Notice tone={amount === null ? 'error' : 'ok'}>
              {amount === null ? (
                'Chưa xác định được số tiền. Kiểm tra đối soát và biểu giá của phiên trước khi gán.'
              ) : (
                <>
                  Số tiền dự kiến trừ: <strong>{amount.toLocaleString('vi-VN')} ₫</strong>
                </>
              )}
            </Notice>
          )}
        </>
      ) : (
        <NativeSelect
          label={decision.kind === 'close' ? 'Lý do' : 'Kết luận'}
          value={code}
          onChange={(e) => setCode(e.currentTarget.value)}
          data={(decision.kind === 'close' ? CLOSE_REASONS : RESOLUTIONS).map(([value, label]) => ({
            value,
            label,
          }))}
        />
      )}
      <Textarea
        label="Ghi chú (bắt buộc)"
        rows={3}
        autosize
        minRows={3}
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.currentTarget.value)}
      />
      <FieldError message={error ?? undefined} />
    </ConfirmDialog>
  );
}
