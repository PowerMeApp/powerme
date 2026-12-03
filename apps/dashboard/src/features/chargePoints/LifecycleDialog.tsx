/**
 * T177 / T225 (UC-OPS-02, UC-ADM-03, STM-3 #4 / #5 / #6) — "Tạm ngừng" / "Hoạt động lại" (Operator
 * of the site, or Admin) and "Gỡ trụ" / "Hủy đăng ký" (Admin) on the charge point page and the
 * registry. The reason is required. When the charge point is offline the dialog warns that it will
 * not get the command; when it answers Rejected / Scheduled / nothing, the lifecycle still changes
 * and `onDone` gets the warning to show on the page. Errors come from the API code.
 */
import type { ChargePointLifecycleResult } from '@powerme/shared';
import {
  errorMessage,
  useDecommissionChargePointMutation,
  useSetChargePointInServiceMutation,
  type ApiError,
  type DetailScope,
} from '../../core/api/api';
import type { Note } from '../../ui/Notice';
import { availabilityWarning, ReasonDialog } from './ReasonDialog';

export type LifecycleAction = 'disable' | 'enable' | 'decommission';

/** Vietnamese text for the refusals of disable / enable / decommission. */
export function lifecycleError(err: unknown, action: LifecycleAction = 'disable'): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'invalid_transition':
      return action === 'decommission'
        ? 'Chỉ gỡ được trụ đang tạm ngừng hoặc trụ chưa kích hoạt'
        : 'Trạng thái trụ đã thay đổi, trang đã được làm mới';
    case 'session_running':
      return 'Trụ đang có phiên sạc hoặc lệnh bắt đầu sạc đang chờ, chưa tạm ngừng được';
    case 'charge_point_not_found':
      return 'Không tìm thấy trụ sạc này';
    case 'invalid_input':
      return 'Lý do không hợp lệ (tối đa 500 ký tự)';
  }
  return errorMessage(err);
}

const DONE: Record<LifecycleAction, string> = {
  disable: 'Đã tạm ngừng trụ',
  enable: 'Trụ đã hoạt động lại',
  decommission: 'Đã gỡ trụ',
};

export function LifecycleDialog({
  chargePointId,
  label,
  action,
  scope = 'operator',
  offline = false,
  registered = false,
  onClose,
  onDone,
}: {
  chargePointId: string;
  /** The code or serial shown in the title. */
  label: string;
  action: LifecycleAction;
  scope?: DetailScope;
  /** The charge point is not connected: the command will not reach it. */
  offline?: boolean;
  /** Decommission of a charge point never activated ("Hủy đăng ký"). */
  registered?: boolean;
  onClose: () => void;
  /** After success, with the result to show (ok, or the ChangeAvailability warning). */
  onDone?: (note: Note) => void;
}) {
  const [toggle, toggled] = useSetChargePointInServiceMutation();
  const [decommission, decommissioned] = useDecommissionChargePointMutation();
  const state = action === 'decommission' ? decommissioned : toggled;
  const confirm = async (reason: string) => {
    const r =
      action === 'decommission'
        ? await decommission({ id: chargePointId, reason })
        : await toggle({ id: chargePointId, action, reason, scope });
    if (!('data' in r)) return;
    const result = r.data as ChargePointLifecycleResult;
    onDone?.(
      result.warnings?.length
        ? {
            tone: 'warn',
            text: `${DONE[action]} ${label}. ${availabilityWarning(result.warnings)}`,
          }
        : {
            tone: 'ok',
            text:
              action === 'decommission' && registered
                ? `Đã hủy đăng ký trụ ${label}.`
                : `${DONE[action]} ${label}.`,
          },
    );
    onClose();
  };
  const title =
    action === 'disable'
      ? `Tạm ngừng trụ ${label}`
      : action === 'enable'
        ? `Cho trụ ${label} hoạt động lại`
        : registered
          ? `Hủy đăng ký trụ ${label}`
          : `Gỡ trụ ${label}`;
  return (
    <ReasonDialog
      title={title}
      confirmLabel={
        action === 'disable'
          ? 'Tạm ngừng'
          : action === 'enable'
            ? 'Hoạt động lại'
            : registered
              ? 'Hủy đăng ký'
              : 'Gỡ trụ'
      }
      danger={action !== 'enable'}
      busy={state.isLoading}
      intro={
        action === 'disable'
          ? 'Tài xế sẽ không thấy trụ này khi tìm trạm và không bắt đầu sạc được (kể cả lệnh từ trang này). Trụ vẫn giữ kết nối với hệ thống. Chỉ tạm ngừng được khi trụ không có phiên sạc.'
          : action === 'enable'
            ? 'Trụ sẽ hiện lại cho tài xế và nhận phiên sạc mới.'
            : registered
              ? 'Trụ đăng ký nhầm, chưa từng kích hoạt, sẽ bị gỡ khỏi sổ đăng ký. Không hoàn tác được.'
              : 'Trụ nghỉ hẳn: không kết nối, không hiện cho tài xế, không kích hoạt lại được. Không hoàn tác được.'
      }
      warning={
        offline && action !== 'decommission'
          ? 'Trụ đang mất kết nối nên sẽ không nhận lệnh đổi trạng thái. Hệ thống vẫn ghi nhận thay đổi; trụ chỉ cập nhật khi nối lại.'
          : undefined
      }
      error={state.error ? lifecycleError(state.error, action) : undefined}
      onConfirm={(reason) => void confirm(reason)}
      onCancel={onClose}
    />
  );
}
