import { Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import type { ReservationDetail } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { errorMessage, type ApiError } from '../../core/api/api';
import { useAppSelector } from '../../core/store/store';
import { Notice } from '../../ui/Notice';
import {
  type BookingSubject,
  useCancelReservationMutation,
  useReservationNoteMutation,
} from './api';
import { money } from './ReservationsPage';

export const CANCEL_MESSAGE: Record<string, string> = {
  pending: 'Yêu cầu đang chờ xử lý. Chưa xác nhận hủy tại trụ.',
  unknown: 'Chưa xác định kết quả tại trụ. Giữ nguyên yêu cầu và kiểm tra lại trạng thái.',
  accepted: 'Trụ đã nhận yêu cầu; đang chờ bằng chứng hủy.',
  rejected: 'Trụ từ chối yêu cầu hủy. Có thể gửi lại với cùng lý do sau khi kiểm tra.',
  offline: 'Trụ ngoại tuyến trước khi gửi. Có thể gửi lại với cùng lý do sau khi kiểm tra.',
  cancelled: 'Máy chủ đã ghi nhận bằng chứng hủy.',
  expired_unconfirmed:
    'Yêu cầu hết hạn chưa được xác nhận tại trụ. Xem trạng thái và phí máy chủ ghi nhận.',
  superseded: 'Yêu cầu không còn hiệu lực. Xem trạng thái mới nhất.',
  cancellation_pending:
    'Đã có yêu cầu hủy đang chờ, có thể do tài xế gửi. Kiểm tra lại trạng thái.',
  cancellation_payload_conflict:
    'Lý do khác với yêu cầu trước. Tải lại và giữ nguyên lý do đã ghi nhận.',
  idempotency_conflict:
    'Khóa yêu cầu đã gắn với nội dung khác. Kiểm tra trạng thái trước khi xử lý tiếp.',
  reservation_terminal: 'Đặt chỗ đã kết thúc. Tải lại trạng thái trước khi xử lý tiếp.',
};
export const canRequestCancellation = (r: ReservationDetail) =>
  r.status === 'active' &&
  (!r.cancellation || ['rejected', 'offline'].includes(r.cancellation.result));
type Intent = {
  key: string;
  reason: string;
  baseline: string | null;
  state: 'uncertain' | 'retryable' | 'done';
};
export function BookingCancellation({
  subject,
  data,
  reload,
}: {
  subject: BookingSubject;
  data: ReservationDetail;
  reload: () => Promise<unknown>;
}) {
  const user = useAppSelector((s) => s.auth.user);
  const storageKey = `powerme.booking.cancel:${user?.user_id}:${user?.operator_id}:${user?.site_id}:${subject.number}`;
  const [intent, setIntent] = useState<Intent | null>(() => {
    try {
      const i = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as Intent | null;
      return i &&
        /^[A-Za-z0-9._:-]{1,128}$/.test(i.key) &&
        typeof i.reason === 'string' &&
        ['uncertain', 'retryable', 'done'].includes(i.state)
        ? i
        : null;
    } catch {
      return null;
    }
  });
  const [opened, setOpened] = useState(false);
  const originalReason = data.cancellation?.cause === 'operator' ? data.cancellation.reason : null;
  const [reason, setReason] = useState(originalReason ?? intent?.reason ?? '');
  const [message, setMessage] = useState('');
  const [send, mutation] = useCancelReservationMutation();
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const store = (next: Intent) => {
    setIntent(next);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* The in-memory intent still prevents duplicate sends. */
    }
  };
  const retryable =
    intent?.state === 'retryable' ||
    (intent?.state === 'uncertain' &&
      data.cancellation?.cause === 'operator' &&
      data.cancellation.reason === intent.reason &&
      data.cancellation.requested_at !== intent.baseline &&
      ['rejected', 'offline'].includes(data.cancellation.result));
  const blocked = !!intent && !retryable;
  async function confirm() {
    if (lock.current || blocked || !canRequestCancellation(data)) return;
    lock.current = true;
    const next: Intent = {
      key: crypto.randomUUID(),
      reason: (originalReason ?? intent?.reason ?? reason).trim(),
      baseline: data.cancellation?.requested_at ?? null,
      state: 'uncertain',
    };
    store(next);
    try {
      const result = await send({
        number: subject.number,
        principal: subject.principal,
        reason: next.reason,
        key: next.key,
      }).unwrap();
      if (!mounted.current) return;
      store({
        ...next,
        state: ['rejected', 'offline'].includes(result.outcome)
          ? 'retryable'
          : ['cancelled', 'expired_unconfirmed', 'superseded'].includes(result.outcome)
            ? 'done'
            : 'uncertain',
      });
      setMessage(CANCEL_MESSAGE[result.outcome] ?? CANCEL_MESSAGE.unknown!);
    } catch (e) {
      if (!mounted.current) return;
      const error = e as ApiError;
      setMessage(
        CANCEL_MESSAGE[error.code ?? ''] ??
          (error.status === 'network' || Number(error.status) >= 500
            ? CANCEL_MESSAGE.unknown!
            : errorMessage(error)),
      );
      if ([400, 401, 403, 404, 405, 413, 415].includes(Number(error.status))) {
        setIntent(null);
        try {
          sessionStorage.removeItem(storageKey);
        } catch {
          /* Memory state is sufficient. */
        }
      }
    } finally {
      lock.current = false;
      if (mounted.current) {
        setOpened(false);
        await reload();
      }
    }
  }
  if (subject.scope !== 'operator' || user?.role !== 'operator_staff') return null;
  return (
    <Stack gap="sm">
      {data.cancellation && (
        <Notice tone="info">
          {CANCEL_MESSAGE[data.cancellation.result] ?? data.cancellation.result}
          {data.cancellation.reason ? ` Lý do: ${data.cancellation.reason}` : ''}
        </Notice>
      )}
      {message && (
        <Notice tone="info" role="status">
          {message}
        </Notice>
      )}
      {blocked && data.status === 'active' && (
        <Notice tone="info">
          Yêu cầu trước chưa cho phép gửi lại. Chỉ kiểm tra trạng thái; không tự gửi thêm yêu cầu.
        </Notice>
      )}
      <Group>
        <Button variant="default" onClick={() => void reload()}>
          Kiểm tra trạng thái
        </Button>
        {canRequestCancellation(data) && (
          <Button
            color="danger"
            disabled={blocked || mutation.isLoading}
            onClick={() => {
              setReason(originalReason ?? intent?.reason ?? reason);
              setOpened(true);
            }}
          >
            Yêu cầu hủy
          </Button>
        )}
      </Group>
      {opened && (
        <ConfirmDialog
          title={`Yêu cầu hủy đặt chỗ #${data.reservation_no}`}
          confirmLabel="Gửi yêu cầu hủy"
          danger
          busy={mutation.isLoading}
          disabled={!reason.trim() || [...reason].length > 2000}
          onCancel={() => setOpened(false)}
          onConfirm={() => void confirm()}
        >
          <Text>
            Đang giữ: {money(data.held_vnd)}. Khoản giữ sẽ được cập nhật khi có kết quả hủy được xác
            nhận.
          </Text>
          <Textarea
            label="Lý do hủy"
            value={reason}
            readOnly={!!originalReason || !!intent}
            onChange={(e) => setReason(e.currentTarget.value)}
            autosize
            minRows={3}
            description={`${[...reason].length}/2000 ký tự`}
            error={[...reason].length > 2000 ? 'Tối đa 2000 ký tự Unicode.' : undefined}
          />
          <Notice tone="info">
            Gửi yêu cầu chưa có nghĩa là trụ đã hủy chỗ. Bạn có thể đóng cửa sổ và quay lại kiểm
            tra.
          </Notice>
        </ConfirmDialog>
      )}
    </Stack>
  );
}

export function BookingNoteEditor({
  subject,
  data,
  reload,
}: {
  subject: BookingSubject;
  data: ReservationDetail;
  reload: () => Promise<unknown>;
}) {
  const [draft, setDraft] = useState(data.operational_note ?? '');
  const [version, setVersion] = useState(data.note_version);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState('');
  const [save, mutation] = useReservationNoteMutation();
  const lock = useRef(false);
  async function submit() {
    if (lock.current || conflict || [...draft].length > 2000) return;
    lock.current = true;
    try {
      const result = await save({
        ...subject,
        operational_note: draft,
        note_version: version,
      }).unwrap();
      setVersion(result.note_version);
      setMessage('Đã lưu ghi chú.');
    } catch (e) {
      if ((e as ApiError).code === 'note_version_conflict') {
        setConflict(true);
        setMessage('Ghi chú đã đổi ở nơi khác. Bản nháp của bạn được giữ nguyên.');
      } else setMessage(errorMessage(e));
    } finally {
      lock.current = false;
    }
  }
  return (
    <Stack gap="sm">
      <Textarea
        label="Ghi chú vận hành"
        value={draft}
        onChange={(e) => setDraft(e.currentTarget.value)}
        autosize
        minRows={4}
        description={`${[...draft].length}/2000 ký tự · để trống để xóa ghi chú`}
        error={[...draft].length > 2000 ? 'Tối đa 2000 ký tự Unicode.' : undefined}
      />
      {message && (
        <Notice tone="info" role="status">
          {message}
        </Notice>
      )}
      {conflict && (
        <>
          <Button variant="default" onClick={() => void reload()}>
            Tải ghi chú mới nhất
          </Button>
          <Text>
            Ghi chú máy chủ (phiên bản {data.note_version}): {data.operational_note ?? '—'}
          </Text>
          <Button
            variant="default"
            disabled={data.note_version === version}
            onClick={() => {
              setVersion(data.note_version);
              setConflict(false);
              setMessage('Đã chọn phiên bản mới. Kiểm tra bản nháp trước khi lưu.');
            }}
          >
            Dùng phiên bản mới, giữ bản nháp
          </Button>
        </>
      )}
      <Button
        onClick={() => void submit()}
        disabled={
          mutation.isLoading || conflict || [...draft].length > 2000 || version > 2147483646
        }
      >
        Lưu ghi chú
      </Button>
    </Stack>
  );
}
