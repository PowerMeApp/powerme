/**
 * T224 — a station is "Hoạt động" or "Tạm ngừng" (reversible, never deleted). Admin (any station)
 * and Operator (its own station) switch it with a required reason: POST …/sites/{id}/suspend |
 * resume. Suspending does not change the charge points' lifecycle; the CSMS refuses it while a
 * session runs or a start is pending (409 `site_has_running_session`).
 */
import { Button, Group, Textarea } from '@mantine/core';
import { IconPlayerPause, IconPlayerPlay } from '@tabler/icons-react';
import { useState } from 'react';
import type { SiteStatus } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import {
  errorMessage,
  useChangeSiteStatusMutation,
  type ApiError,
  type RevenueScope,
} from '../../core/api/api';
import type { StateLabels } from '../../ui/HistoryTable';
import { StatusBadge } from '../../ui/StatusBadge';
import { Notice } from '../../ui/Notice';
import { availabilityWarning } from '../chargePoints/ReasonDialog';

/** status → [label, tone]; also the labels of the "Lịch sử trạng thái" tab. */
export const SITE_STATUS: StateLabels = {
  active: ['Hoạt động', 'ok'],
  suspended: ['Tạm ngừng', 'major'],
};

export const REASON_MAX = 500;

export function SiteStatusBadge({ status }: { status: SiteStatus }) {
  const [label, tone] = SITE_STATUS[status] ?? [status, 'muted'];
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}

/** Vietnamese text for the refusals of suspend / resume. */
export function siteStatusError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'site_has_running_session':
      return 'Trạm đang có phiên sạc hoặc lệnh bắt đầu sạc đang chờ, chưa tạm ngừng được. Hãy chờ các phiên kết thúc.';
    case 'site_already_suspended':
      return 'Trạm đã ở trạng thái Tạm ngừng, trang đã được làm mới';
    case 'site_already_active':
      return 'Trạm đã ở trạng thái Hoạt động, trang đã được làm mới';
    case 'site_not_found':
      return 'Không tìm thấy trạm sạc này';
    case 'invalid_input':
      return 'Nhập lý do (tối đa 500 ký tự)';
  }
  return errorMessage(err);
}

export function SiteStatusDialog({
  scope,
  siteId,
  siteName,
  status,
  onClose,
}: {
  scope: RevenueScope;
  siteId: string;
  siteName: string;
  /** The current status: the dialog switches to the other one. */
  status: SiteStatus;
  onClose: () => void;
}) {
  const suspend = status === 'active';
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [send, { error, isLoading }] = useChangeSiteStatusMutation();
  const confirm = async () => {
    if (warning) return onClose();
    const trimmed = reason.trim();
    if (!trimmed) return setMissing(true);
    const r = await send({
      scope,
      siteId,
      action: suspend ? 'suspend' : 'resume',
      reason: trimmed,
    });
    if ('data' in r && r.data) {
      if (r.data.warnings?.length) setWarning(availabilityWarning(r.data.warnings));
      else onClose();
    }
  };
  return (
    <ConfirmDialog
      title={suspend ? `Tạm ngừng trạm ${siteName}` : `Cho trạm ${siteName} hoạt động lại`}
      confirmLabel={warning ? 'Đóng' : suspend ? 'Tạm ngừng' : 'Hoạt động lại'}
      danger={suspend && !warning}
      busy={isLoading}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    >
      <p>
        {suspend
          ? 'Mọi trụ của trạm sẽ không dùng được cho tới khi trạm hoạt động lại. Vòng đời từng trụ không đổi; lịch sử phiên và doanh thu được giữ. Chỉ tạm ngừng được khi trạm không có phiên sạc đang chạy.'
          : 'Các trụ của trạm sẽ nhận phiên sạc mới trở lại (trừ trụ đang tạm ngừng riêng).'}
      </p>
      <Textarea
        disabled={!!warning}
        label="Lý do"
        required
        value={reason}
        maxLength={REASON_MAX}
        autosize
        minRows={2}
        error={missing ? 'Nhập lý do' : undefined}
        onChange={(e) => {
          setReason(e.currentTarget.value);
          setMissing(false);
        }}
      />
      {error && <FieldError message={siteStatusError(error)} />}
      {warning && <Notice tone="warn">Đã ghi nhận trạng thái trạm. {warning}</Notice>}
    </ConfirmDialog>
  );
}

/** "Trạng thái" row of the "Thông tin" tab: the badge and "Tạm ngừng" / "Hoạt động lại". */
export function SiteStatusControl({
  scope,
  siteId,
  siteName,
  status,
}: {
  scope: RevenueScope;
  siteId: string;
  siteName: string;
  status: SiteStatus;
}) {
  const [open, setOpen] = useState(false);
  const suspend = status === 'active';
  return (
    <Group gap="sm">
      <SiteStatusBadge status={status} />
      <Button
        size="compact-sm"
        variant="default"
        leftSection={
          suspend ? (
            <IconPlayerPause size={14} aria-hidden="true" />
          ) : (
            <IconPlayerPlay size={14} aria-hidden="true" />
          )
        }
        onClick={() => setOpen(true)}
      >
        {suspend ? 'Tạm ngừng' : 'Hoạt động lại'}
      </Button>
      {open && (
        <SiteStatusDialog
          scope={scope}
          siteId={siteId}
          siteName={siteName}
          status={status}
          onClose={() => setOpen(false)}
        />
      )}
    </Group>
  );
}
