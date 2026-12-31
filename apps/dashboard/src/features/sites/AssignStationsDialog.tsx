/**
 * T246 (UC-ADM-15): give one Operator account more stations — the free stations (no Operator yet),
 * picked in a searchable list (type the code or name, accents ignored). Opened from
 * "Nhân sự" ("…" → "Gán trạm", "Gán trạm ngay" after creating an account) and the staff detail
 * page. Each station is one PUT /admin/v1/sites/{id}/operator, in order; the first failure stops
 * and names the station. Stations of another account are moved from "Trạm sạc" ("Đổi nhân viên").
 */
import { Loader, MultiSelect } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import {
  errorMessage,
  useAssignSiteOperatorMutation,
  useSiteAssignmentsQuery,
} from '../../core/api/api';
import { matchesSearch } from '../../core/search/search';
import { Notice } from '../../ui/Notice';
import { userError } from '../users/format';

export function AssignStationsDialog({
  userId,
  onClose,
  onDone,
}: {
  userId: string;
  onClose: () => void;
  /** Called with "Đã gán …" after at least one station was assigned. */
  onDone: (text: string) => void;
}) {
  const { data, error, isLoading } = useSiteAssignmentsQuery();
  const [assign] = useAssignSiteOperatorMutation();
  const [picked, setPicked] = useState<string[]>([]);
  const [missing, setMissing] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const account = data?.operators.find((o) => o.operator_user_id === userId);
  const free = (data?.unassigned_sites ?? []).filter((s) => s.operator_id === account?.operator_id);
  const blocked = !account
    ? null
    : account.operator_status !== 'active'
      ? 'Đơn vị vận hành của tài khoản này đã ngừng hoạt động, không gán thêm trạm được.'
      : account.account_status !== 'active'
        ? 'Tài khoản đang bị khoá, không gán thêm trạm được.'
        : null;

  async function submit() {
    if (!account || blocked) return onClose();
    setFailure(undefined);
    if (!picked.length) return setMissing(true);
    setBusy(true);
    const ok: string[] = [];
    for (const id of picked) {
      const site = free.find((s) => s.site_id === id);
      const res = await assign({ siteId: id, operator_user_id: account.operator_user_id });
      if ('error' in res) {
        setFailure(
          `${site ? `${site.site_code} · ${site.site_name}` : id}: ${userError(res.error)}`,
        );
        break;
      }
      ok.push(site?.site_code ?? id);
    }
    setBusy(false);
    if (ok.length) onDone(`Đã gán ${ok.join(', ')} cho ${account.email}`);
  }

  return (
    <ConfirmDialog
      title={account ? `Gán trạm cho ${account.full_name}` : 'Gán trạm'}
      confirmLabel={picked.length ? `Gán ${picked.length} trạm` : 'Gán trạm'}
      size={560}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void submit()}
    >
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error ? (
        <Notice tone="error">{errorMessage(error)}</Notice>
      ) : !account ? (
        <Notice tone="warn">Không tìm thấy tài khoản nhân viên vận hành này.</Notice>
      ) : blocked ? (
        <Notice tone="warn">{blocked}</Notice>
      ) : (
        <>
          <p className="muted small">
            {account.email} · {account.operator_name} · đang phụ trách {account.sites.length} trạm.
          </p>
          {free.length ? (
            <MultiSelect
              label="Trạm chưa có nhân viên phụ trách"
              placeholder={picked.length ? undefined : 'Gõ mã hoặc tên trạm'}
              searchable
              hidePickedOptions
              data={free.map((s) => ({
                value: s.site_id,
                label: `${s.site_code} · ${s.site_name}`,
              }))}
              filter={({ options, search }) =>
                options.filter((o) => !('value' in o) || matchesSearch(search, [o.label]))
              }
              nothingFoundMessage="Không có trạm nào khớp"
              value={picked}
              onChange={(v) => {
                setPicked(v);
                setMissing(false);
              }}
              error={missing ? 'Chọn ít nhất một trạm' : undefined}
            />
          ) : (
            <p className="muted small">
              Mọi trạm đều đã có nhân viên phụ trách. Đổi nhân viên ở{' '}
              <Link to="/admin/sites">Trạm sạc</Link> hoặc{' '}
              <Link to="/admin/sites/new">tạo trạm mới</Link>.
            </p>
          )}
        </>
      )}
      <FieldError message={failure} />
    </ConfirmDialog>
  );
}
