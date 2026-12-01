/**
 * "Trạm & trụ" dialogs (QA-25): create a site with an order of charge points by catalog model,
 * add charge points to a site, edit a site (T207), and the one-time result with every new password.
 */
import { Button, Checkbox, Group, Loader, Modal, Stack, Table } from '@mantine/core';
import { IconCopy, IconPlus, IconTrash } from '@tabler/icons-react';
import { useRef, useState } from 'react';
import type { AdminSite, ProvisionSiteResult, UpdateSiteRequest } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import {
  useAddSiteChargePointsMutation,
  useAdminOperatorsQuery,
  useCreateAdminSiteMutation,
  useListChargePointModelsQuery,
  useUpdateAdminSiteMutation,
  type ChargePointModel,
} from '../../core/api/api';
import { Notice } from '../../ui/Notice';
import {
  credentialsText,
  MAX_ADDRESS,
  MAX_CHARGE_POINTS,
  MAX_SITE_CODE,
  MAX_SITE_NAME,
  modelSpec,
  orderTotal,
  parseOrder,
  siteError,
  validateSite,
  type OrderRow,
  type SiteFormErrors,
  type SiteFormValues,
} from './format';

function useOrder() {
  const next = useRef(1);
  const [rows, setRows] = useState<OrderRow[]>([{ key: 0, model_code: '', count: '1' }]);
  return {
    rows,
    add: () => setRows((r) => [...r, { key: next.current++, model_code: '', count: '1' }]),
    remove: (key: number) => setRows((r) => r.filter((x) => x.key !== key)),
    change: (key: number, patch: Partial<OrderRow>) =>
      setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x))),
  };
}

/** Rows of [model | số lượng] with add / remove and the running total. */
function OrderList({
  order,
  models,
  error,
}: {
  order: ReturnType<typeof useOrder>;
  models: ChargePointModel[] | undefined;
  error?: string | undefined;
}) {
  const total = orderTotal(order.rows);
  return (
    <fieldset className="connectors" aria-label="Danh sách trụ theo model">
      <legend>Trụ theo model</legend>
      {!models ? (
        <Loader size="sm" aria-label="Đang tải danh mục model…" />
      ) : (
        order.rows.map((r, i) => {
          const m = models.find((x) => x.code === r.model_code);
          return (
            <div className="order-row" key={r.key}>
              <Field label={`Model dòng ${i + 1}`}>
                {(a11y) => (
                  <select
                    {...a11y}
                    className="input"
                    value={r.model_code}
                    onChange={(e) => order.change(r.key, { model_code: e.currentTarget.value })}
                  >
                    <option value="">Chọn model</option>
                    {models.map((x) => (
                      <option key={x.code} value={x.code}>
                        {x.code}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label={`Số lượng dòng ${i + 1}`}>
                {(a11y) => (
                  <input
                    {...a11y}
                    className="input"
                    inputMode="numeric"
                    maxLength={2}
                    value={r.count}
                    onChange={(e) => order.change(r.key, { count: e.currentTarget.value })}
                  />
                )}
              </Field>
              <Button
                type="button"
                variant="subtle"
                color="slate"
                aria-label={`Xoá dòng ${i + 1}`}
                onClick={() => order.remove(r.key)}
              >
                <IconTrash size={16} aria-hidden="true" />
              </Button>
              <p className="muted small order-spec">{m ? modelSpec(m) : ' '}</p>
            </div>
          );
        })
      )}
      <Button
        type="button"
        variant="default"
        size="compact-sm"
        leftSection={<IconPlus size={14} aria-hidden="true" />}
        onClick={order.add}
      >
        Thêm dòng
      </Button>
      <p className={total > MAX_CHARGE_POINTS ? 'form-error' : 'muted small'}>
        Tổng: {total} trụ (tối đa {MAX_CHARGE_POINTS})
      </p>
      <FieldError message={error} />
    </fieldset>
  );
}

const EMPTY: SiteFormValues = {
  operator_id: '',
  site_code: '',
  site_name: '',
  address: '',
  latitude: '',
  longitude: '',
  vinfast_only: false,
};

/** "Tạo trạm": site fields plus an optional order (0–20 charge points). */
export function CreateSiteDialog({
  onDone,
  onCancel,
}: {
  onDone: (r: ProvisionSiteResult) => void;
  onCancel: () => void;
}) {
  const operators = useAdminOperatorsQuery().data?.items.filter((o) => o.status === 'active');
  const models = useListChargePointModelsQuery().data?.items;
  const [createSite, { isLoading }] = useCreateAdminSiteMutation();
  const [v, setV] = useState<SiteFormValues>(EMPTY);
  const [errors, setErrors] = useState<SiteFormErrors>({});
  const [server, setServer] = useState<string>();
  const order = useOrder();
  const set = (patch: Partial<SiteFormValues>) => setV((x) => ({ ...x, ...patch }));

  async function submit() {
    setServer(undefined);
    const { errors: e, latitude, longitude } = validateSite(v);
    const items = parseOrder(order.rows, 0);
    if (!items.ok) e.order = items.message;
    setErrors(e);
    if (Object.keys(e).length || !items.ok) return;
    const address = v.address.trim();
    const res = await createSite({
      operator_id: Number(v.operator_id),
      site_code: v.site_code.trim(),
      site_name: v.site_name.trim(),
      ...(address ? { address } : {}),
      ...(latitude !== null && longitude !== null ? { latitude, longitude } : {}),
      vinfast_only: v.vinfast_only,
      charge_points: items.items,
    });
    if ('error' in res) {
      const msg = siteError(res.error);
      const code = (res.error as { code?: string }).code;
      if (code === 'site_code_exists') setErrors({ site_code: msg });
      else if (code === 'operator_not_active' || code === 'operator_not_found')
        setErrors({ operator_id: msg });
      else setServer(msg);
      return;
    }
    onDone(res.data);
  }

  return (
    <ConfirmDialog
      title="Tạo trạm"
      confirmLabel="Tạo trạm"
      size={640}
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      <Field label="Đơn vị vận hành" error={errors.operator_id}>
        {(a11y) => (
          <select
            {...a11y}
            className="input"
            value={v.operator_id}
            onChange={(e) => set({ operator_id: e.currentTarget.value })}
          >
            <option value="">Chọn đơn vị</option>
            {operators?.map((o) => (
              <option key={o.id} value={o.id}>
                {o.legal_name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Mã trạm" error={errors.site_code}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            maxLength={MAX_SITE_CODE + 5}
            placeholder="VD: HCM-TD-03 (mã tỉnh trước)"
            value={v.site_code}
            onChange={(e) => set({ site_code: e.currentTarget.value })}
          />
        )}
      </Field>
      <Field label="Tên trạm" error={errors.site_name}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            maxLength={MAX_SITE_NAME + 10}
            value={v.site_name}
            onChange={(e) => set({ site_name: e.currentTarget.value })}
          />
        )}
      </Field>
      <Field label="Địa chỉ (tuỳ chọn)" error={errors.address}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            maxLength={MAX_ADDRESS + 10}
            value={v.address}
            onChange={(e) => set({ address: e.currentTarget.value })}
          />
        )}
      </Field>
      <div className="order-coords">
        <Field label="Vĩ độ (tuỳ chọn)" error={errors.latitude}>
          {(a11y) => (
            <input
              {...a11y}
              className="input"
              inputMode="decimal"
              placeholder="10.7769"
              value={v.latitude}
              onChange={(e) => set({ latitude: e.currentTarget.value })}
            />
          )}
        </Field>
        <Field label="Kinh độ (tuỳ chọn)" error={errors.longitude}>
          {(a11y) => (
            <input
              {...a11y}
              className="input"
              inputMode="decimal"
              placeholder="106.7009"
              value={v.longitude}
              onChange={(e) => set({ longitude: e.currentTarget.value })}
            />
          )}
        </Field>
      </div>
      <Checkbox
        label="Chỉ phục vụ xe VinFast"
        checked={v.vinfast_only}
        onChange={(e) => set({ vinfast_only: e.currentTarget.checked })}
      />
      <OrderList order={order} models={models} error={errors.order} />
      <FieldError message={server} />
    </ConfirmDialog>
  );
}

/** "Thêm trụ" to an existing site: the order only (1–20 charge points). */
export function AddChargePointsDialog({
  site,
  onDone,
  onCancel,
}: {
  site: AdminSite;
  onDone: (r: ProvisionSiteResult) => void;
  onCancel: () => void;
}) {
  const models = useListChargePointModelsQuery().data?.items;
  const [addChargePoints, { isLoading }] = useAddSiteChargePointsMutation();
  const [error, setError] = useState<string>();
  const order = useOrder();

  async function submit() {
    const items = parseOrder(order.rows, 1);
    if (!items.ok) return setError(items.message);
    setError(undefined);
    const res = await addChargePoints({ siteId: site.site_id, charge_points: items.items });
    if ('error' in res) return setError(siteError(res.error));
    onDone(res.data);
  }

  return (
    <ConfirmDialog
      title={`Thêm trụ vào ${site.site_code}`}
      confirmLabel="Thêm trụ"
      size={640}
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      <p className="muted small">
        {site.site_name} · {site.operator_name}
      </p>
      <OrderList order={order} models={models} error={error} />
    </ConfirmDialog>
  );
}

function CopyButton({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="compact-sm"
      variant="subtle"
      color="slate"
      leftSection={<IconCopy size={14} aria-hidden="true" />}
      aria-label={label}
      onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true))}
    >
      {copied ? 'Đã chép' : 'Chép'}
    </Button>
  );
}

/** One-time credentials of the new charge points; closes only on the explicit button. */
export function ProvisionResultDialog({
  result,
  onClose,
}: {
  result: ProvisionSiteResult;
  onClose: () => void;
}) {
  const cps = result.charge_points;
  const [copiedAll, setCopiedAll] = useState(false);
  const title = cps.length
    ? `Đã tạo ${cps.length} trụ — mật khẩu chỉ hiện một lần`
    : `Đã tạo trạm ${result.site.site_code}`;
  return (
    <Modal
      opened
      onClose={() => undefined}
      title={title}
      size={980}
      closeOnEscape={false}
      closeOnClickOutside={false}
      withCloseButton={false}
      classNames={{ title: 'dialog-title', body: 'dialog-body' }}
    >
      <Stack gap="md">
        <p>
          Trạm <b>{result.site.site_code}</b> · {result.site.site_name} ·{' '}
          {result.site.operator_name}
        </p>
        {cps.length > 0 && (
          <>
            <Notice tone="error">
              Mật khẩu chỉ hiện một lần — chép và lưu lại trước khi đóng hộp thoại này.
            </Notice>
            <div className="table-scroll">
              <Table aria-label="Trụ vừa tạo">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th scope="col">Mã in</Table.Th>
                    <Table.Th scope="col">Serial</Table.Th>
                    <Table.Th scope="col">Model</Table.Th>
                    <Table.Th scope="col">OCPP URL</Table.Th>
                    <Table.Th scope="col">Mật khẩu</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {cps.map((c) => (
                    <Table.Tr key={c.charge_point_id} aria-label={`Trụ ${c.display_code}`}>
                      <Table.Td className="cell-title nowrap">{c.display_code}</Table.Td>
                      <Table.Td className="nowrap">{c.serial_number}</Table.Td>
                      <Table.Td className="nowrap">{c.model_code}</Table.Td>
                      <Table.Td>
                        <Group gap={4} wrap="nowrap">
                          <code className="small">{c.ocpp_url}</code>
                          <CopyButton
                            label={`Chép OCPP URL ${c.display_code}`}
                            value={c.ocpp_url}
                          />
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={4} wrap="nowrap">
                          <code>{c.password}</code>
                          <CopyButton
                            label={`Chép mật khẩu ${c.display_code}`}
                            value={c.password}
                          />
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </div>
            {result.simulator_available && (
              <Notice tone="ok">
                Trụ đã hiện &quot;Chờ kích hoạt&quot; ở simulator /sim/ — nhập mật khẩu tại đó để
                nối.
              </Notice>
            )}
          </>
        )}
        <Group justify="flex-end" gap="sm">
          {cps.length > 0 && (
            <Button
              type="button"
              variant="default"
              leftSection={<IconCopy size={16} aria-hidden="true" />}
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(credentialsText(result.site, cps))
                  .then(() => setCopiedAll(true))
              }
            >
              {copiedAll ? 'Đã chép tất cả' : 'Chép tất cả'}
            </Button>
          )}
          <Button color="teal" onClick={onClose}>
            {cps.length ? 'Đã lưu mật khẩu, đóng' : 'Đóng'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/**
 * "Sửa trạm" (T207): name, address, coordinates and the VinFast flag. The site code is shown but
 * read-only (BR-P53: its province part is in every display code). Only changed fields are sent.
 */
export function EditSiteDialog({
  site,
  onDone,
  onCancel,
}: {
  site: AdminSite;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [updateSite, { isLoading }] = useUpdateAdminSiteMutation();
  const initial: SiteFormValues = {
    operator_id: site.operator_id,
    site_code: site.site_code,
    site_name: site.site_name,
    address: site.address ?? '',
    latitude: site.latitude === null ? '' : String(site.latitude),
    longitude: site.longitude === null ? '' : String(site.longitude),
    vinfast_only: site.vinfast_only,
  };
  const [v, setV] = useState<SiteFormValues>(initial);
  const [errors, setErrors] = useState<SiteFormErrors>({});
  const [server, setServer] = useState<string>();
  const set = (patch: Partial<SiteFormValues>) => setV((x) => ({ ...x, ...patch }));

  async function submit() {
    setServer(undefined);
    const { errors: e, latitude, longitude } = validateSite(v);
    setErrors(e);
    if (Object.keys(e).length) return;
    const change: UpdateSiteRequest = {};
    if (v.site_name.trim() !== site.site_name) change.site_name = v.site_name.trim();
    const address = v.address.trim() || null;
    if (address !== site.address) change.address = address;
    if (latitude !== site.latitude || longitude !== site.longitude) {
      change.latitude = latitude;
      change.longitude = longitude;
    }
    if (v.vinfast_only !== site.vinfast_only) change.vinfast_only = v.vinfast_only;
    if (Object.keys(change).length === 0) return onCancel();
    const res = await updateSite({ siteId: site.site_id, ...change });
    if ('error' in res) return setServer(siteError(res.error));
    onDone();
  }

  return (
    <ConfirmDialog
      title={`Sửa trạm ${site.site_code}`}
      confirmLabel="Lưu"
      size={560}
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      <Field label="Mã trạm (không đổi được)">
        {(a11y) => <input {...a11y} className="input" value={site.site_code} readOnly disabled />}
      </Field>
      <Field label="Tên trạm" error={errors.site_name}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            maxLength={MAX_SITE_NAME + 10}
            value={v.site_name}
            onChange={(e) => set({ site_name: e.currentTarget.value })}
          />
        )}
      </Field>
      <Field label="Địa chỉ (tuỳ chọn)" error={errors.address}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            maxLength={MAX_ADDRESS + 10}
            value={v.address}
            onChange={(e) => set({ address: e.currentTarget.value })}
          />
        )}
      </Field>
      <div className="order-coords">
        <Field label="Vĩ độ (tuỳ chọn)" error={errors.latitude}>
          {(a11y) => (
            <input
              {...a11y}
              className="input"
              inputMode="decimal"
              value={v.latitude}
              onChange={(e) => set({ latitude: e.currentTarget.value })}
            />
          )}
        </Field>
        <Field label="Kinh độ (tuỳ chọn)" error={errors.longitude}>
          {(a11y) => (
            <input
              {...a11y}
              className="input"
              inputMode="decimal"
              value={v.longitude}
              onChange={(e) => set({ longitude: e.currentTarget.value })}
            />
          )}
        </Field>
      </div>
      <Checkbox
        label="Chỉ phục vụ xe VinFast"
        checked={v.vinfast_only}
        onChange={(e) => set({ vinfast_only: e.currentTarget.checked })}
      />
      <FieldError message={server} />
    </ConfirmDialog>
  );
}
