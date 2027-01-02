/**
 * "Đổi trạm" of a charge point not activated yet (PATCH /admin/v1/charge-points/{id}): from
 * the "…" menu of the Trụ sạc list and from the charge point page (Admin).
 */
import { useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useChangeChargePointSiteMutation, type ApiError } from '../../core/api/api';
import { SitePicker } from '../sites/SitePicker';
import { registryError } from './format';

export interface ChangeSiteTarget {
  id: string;
  serial_number: string;
  site: { id: string } | null;
}

export function ChangeSiteDialog({
  cp,
  onCancel,
  onDone,
}: {
  cp: ChangeSiteTarget;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [site, setSite] = useState(cp.site?.id ?? '');
  const [change, { isLoading }] = useChangeChargePointSiteMutation();
  const [error, setError] = useState('');
  async function submit() {
    if (!site) return setError('Chọn trạm được giao.');
    const result = await change({ id: cp.id, body: { site_id: Number(site) } });
    if ('error' in result)
      return setError(
        (result.error as ApiError).code === 'not_registered'
          ? 'Chỉ đổi được site trước khi trụ được kích hoạt.'
          : registryError(result.error),
      );
    onDone();
  }
  return (
    <ConfirmDialog
      title={`Đổi trạm · ${cp.serial_number}`}
      confirmLabel="Lưu"
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      <SitePicker value={site} onChange={setSite} error={error || undefined} />
    </ConfirmDialog>
  );
}
