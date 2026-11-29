/**
 * "Cấp lại mật khẩu" for a charge point that is onboarded but has never connected (the password
 * shown at onboarding was lost): confirm, issue a new one (the old one stops working), then show the
 * credential once with copy and download. Closing clears the password from the store.
 */
import { Button, Modal, Stack } from '@mantine/core';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import { errorMessage, useReissueCredentialMutation, type ApiError } from '../../core/api/api';
import { Credential } from './Credential';

/** Vietnamese text for the refusals; never the raw error. */
export function reissueError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'not_awaiting_connection':
      return 'Trụ không còn ở trạng thái chờ kết nối';
    case 'charge_point_not_found':
      return 'Không tìm thấy trụ sạc này';
  }
  return errorMessage(err);
}

export function ActivateDialog({
  chargePointId,
  label,
  onClose,
}: {
  chargePointId: string;
  /** The code or serial shown in the title. */
  label: string;
  onClose: () => void;
}) {
  const [reissue, { data, error, isLoading, reset }] = useReissueCredentialMutation();
  const close = () => {
    reset(); // the password must not stay in the store
    onClose();
  };
  if (!data)
    return (
      <ConfirmDialog
        title={`Cấp lại mật khẩu cho trụ ${label}`}
        confirmLabel="Cấp mật khẩu mới"
        busy={isLoading}
        onConfirm={() => void reissue(chargePointId)}
        onCancel={close}
      >
        <p>
          Trụ chưa kết nối lần nào. Hệ thống cấp mật khẩu mới để kỹ thuật viên nhập vào trụ. Mật
          khẩu cũ sẽ không dùng được nữa.
        </p>
        {error && <FieldError message={reissueError(error)} />}
      </ConfirmDialog>
    );
  return (
    <Modal
      opened
      onClose={close}
      title="Thông tin đăng nhập của trụ sạc"
      size={560}
      closeOnEscape={false}
      closeOnClickOutside={false}
      withCloseButton={false}
      classNames={{ title: 'dialog-title', body: 'dialog-body' }}
    >
      <Stack gap="md">
        <Credential
          result={data}
          actions={
            <Button type="button" onClick={close}>
              Đã lưu, đóng
            </Button>
          }
        />
      </Stack>
    </Modal>
  );
}
