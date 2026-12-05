/**
 * Activating one registered charge point (screen 19, WF-05 phương án A), shared by "Kích hoạt trụ"
 * and the charge point's own page: "Trụ đã lắp đặt xong tại trạm?" → POST activate → the OCPP
 * password once, in a dialog that closes only on its buttons (as for "Cấp lại mật khẩu"). Closing
 * the tab while the password is on screen asks first; the password leaves the store on close.
 */
import { Button, Modal, Stack } from '@mantine/core';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import { useActivateChargePointMutation } from '../../core/api/api';
import { Credential } from './Credential';
import { activateError } from './format';

/** What the dialogs show of the charge point (a registry row or a charge point page). */
export interface ActivateTarget {
  id: string;
  serial_number: string;
  model: string | null;
  site: { site_name: string } | null;
}

export function ActivateFlow({
  cp,
  onCancel,
  onFinished,
  doneLabel,
  viewLink = true,
}: {
  cp: ActivateTarget;
  /** "Hủy" before activating. */
  onCancel: () => void;
  /** The password dialog closed with its main button. */
  onFinished: () => void;
  doneLabel: string;
  /** "Xem trụ sạc" in the password dialog (not needed on the charge point's own page). */
  viewLink?: boolean;
}) {
  const [activate, { data: result, isLoading, reset, error }] = useActivateChargePointMutation();

  useEffect(() => {
    if (!result) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [result]);

  if (result)
    return (
      <Modal
        opened
        onClose={() => {
          reset();
          onFinished();
        }}
        title="Thông tin đăng nhập của trụ sạc"
        size={560}
        closeOnEscape={false}
        closeOnClickOutside={false}
        withCloseButton={false}
        classNames={{ title: 'dialog-title', body: 'dialog-body' }}
      >
        <Stack gap="md">
          <Credential
            result={result}
            actions={
              <>
                {viewLink && (
                  <Button
                    component={Link}
                    variant="default"
                    to={`/operator/charge-points/${result.charge_point_id}`}
                    onClick={() => reset()}
                  >
                    Xem trụ sạc
                  </Button>
                )}
                <Button
                  type="button"
                  onClick={() => {
                    reset(); // the password must not stay in the store
                    onFinished();
                  }}
                >
                  {doneLabel}
                </Button>
              </>
            }
          />
        </Stack>
      </Modal>
    );

  return (
    <ConfirmDialog
      title="Trụ đã lắp đặt xong tại trạm?"
      confirmLabel="Kích hoạt"
      busy={isLoading}
      onConfirm={() => void activate(cp.id)}
      onCancel={() => {
        reset();
        onCancel();
      }}
    >
      <p>
        Trụ <b>{cp.serial_number}</b>
        {cp.model && <> ({cp.model})</>}
        {cp.site && (
          <>
            {' '}
            tại trạm <b>{cp.site.site_name}</b>
          </>
        )}
        . Hệ thống tạo súng theo model và cấp mật khẩu kết nối. Mật khẩu chỉ hiện một lần.
      </p>
      {error && <FieldError message={activateError(error)} />}
    </ConfirmDialog>
  );
}
