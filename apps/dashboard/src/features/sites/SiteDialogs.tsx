/**
 * "Trạm & trụ" dialogs (QA-25): create a site with an order of charge points by catalog model,
 * add charge points to a site, edit a site (T207), and the one-time result with every new password.
 * T210: "Tạo trạm" also attaches the site's one Operator account (OperatorAccount.tsx) after the
 * site is created; if that fails the site and its passwords still show, with a warning.
 */
import { Button, Checkbox, Group, Loader, Modal, Stack, Table } from '@mantine/core';
import { IconCopy, IconDownload, IconPlus, IconTrash } from '@tabler/icons-react';
import { lazy, Suspense, useRef, useState } from 'react';
import type { AdminSite, ProvisionSiteResult, UpdateSiteRequest } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import {
  useAddSiteChargePointsMutation,
  useCreateAdminSiteMutation,
  useListChargePointModelsQuery,
  useUpdateAdminSiteMutation,
  type ChargePointModel,
} from '../../core/api/api';
import { vietmapTileKey } from '../../core/config/env';
import { saveFile } from '../../core/download/saveFile';
import { Notice } from '../../ui/Notice';
import type { MapFailure } from '../chargePoints/ChargePointMap';
import { useSoleOperator } from '../operators/useSoleOperator';
import { STAFF_ROLE } from '../users/format';
import {
  credentialsFile,
  credentialsFileName,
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
import {
  AccountFields,
  EMPTY_ACCOUNT,
  useLinkAccount,
  validateAccount,
  type AccountErrors,
  type AccountOutcome,
} from './OperatorAccount';

const SiteLocationPicker = lazy(() => import('./SiteLocationPicker'));

/** Both coordinate fields as numbers in range, or null. */
function typedPoint(v: SiteFormValues): { latitude: number; longitude: number } | null {
  const lat = Number(v.latitude.trim().replace(',', '.'));
  const lng = Number(v.longitude.trim().replace(',', '.'));
  if (!v.latitude.trim() || !v.longitude.trim() || !Number.isFinite(lat) || !Number.isFinite(lng))
    return null;
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { latitude: lat, longitude: lng } : null;
}

/** "Chọn trên bản đồ": the map picker under the coordinate fields, or why there is no map. */
function MapPicker({
  value,
  onPick,
}: {
  value: { latitude: number; longitude: number } | null;
  onPick: (latitude: number, longitude: number) => void;
}) {
  const tileKey = vietmapTileKey();
  const [failed, setFailed] = useState<MapFailure | null>(null);
  if (!tileKey || failed)
    return (
      <p className="muted small" role="status">
        {!tileKey
          ? 'Chưa cấu hình khoá bản đồ Vietmap.'
          : 'Không tải được bản đồ Vietmap (khoá sai, hết hạn mức hoặc mất mạng).'}{' '}
        Hãy nhập vĩ độ, kinh độ ở trên.
      </p>
    );
  return (
    <Suspense fallback={<p className="muted small">Đang tải bản đồ…</p>}>
      <SiteLocationPicker tileKey={tileKey} value={value} onPick={onPick} onError={setFailed} />
      <p className="muted small">
        Bấm vào bản đồ để đặt ghim, kéo để di chuyển, nút + / − để phóng to thu nhỏ.
      </p>
    </Suspense>
  );
}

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
  site_code: '',
  site_name: '',
  address: '',
  latitude: '',
  longitude: '',
  vinfast_only: false,
};

/** "Tạo trạm": site fields, an optional order (0–20 charge points) and the Operator account. */
export function CreateSiteDialog({
  onDone,
  onCancel,
}: {
  onDone: (r: ProvisionSiteResult, account?: AccountOutcome) => void;
  onCancel: () => void;
}) {
  const { operator, missing } = useSoleOperator();
  const models = useListChargePointModelsQuery({ active: true }).data?.items;
  const [showMap, setShowMap] = useState(false);
  const [createSite, { isLoading }] = useCreateAdminSiteMutation();
  const [v, setV] = useState<SiteFormValues>(EMPTY);
  const [errors, setErrors] = useState<SiteFormErrors>({});
  const [server, setServer] = useState<string>();
  const order = useOrder();
  const [account, setAccount] = useState(EMPTY_ACCOUNT);
  const [accountErrors, setAccountErrors] = useState<AccountErrors>({});
  const [linking, setLinking] = useState(false);
  const link = useLinkAccount();
  const set = (patch: Partial<SiteFormValues>) => setV((x) => ({ ...x, ...patch }));

  async function submit() {
    setServer(undefined);
    const { errors: e, latitude, longitude } = validateSite(v);
    const items = parseOrder(order.rows, 0);
    if (!items.ok) e.order = items.message;
    setErrors(e);
    const ae = validateAccount(account);
    setAccountErrors(ae);
    if (Object.keys(e).length || !items.ok || Object.keys(ae).length) return;
    if (!operator) return setServer('Chưa có đơn vị vận hành đang hoạt động để gắn trạm');
    const address = v.address.trim();
    const res = await createSite({
      operator_id: Number(operator.id),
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
      else setServer(msg);
      return;
    }
    // Step 2: the site exists now, so whatever happens its passwords go to the result dialog.
    setLinking(true);
    const linked = await link(res.data.site, account);
    setLinking(false);
    onDone(
      res.data,
      linked.ok
        ? {
            ok: true,
            email: linked.account.email,
            staff_role: linked.account.staff_role ?? account.staff_role,
            created: account.mode === 'new',
          }
        : { ok: false, reason: linked.reason },
    );
  }

  return (
    <ConfirmDialog
      title="Tạo trạm"
      confirmLabel="Tạo trạm"
      size={760}
      scrollBodyHeight="min(65dvh, 620px)"
      busy={isLoading || linking}
      disabled={missing}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      {missing && (
        <Notice tone="error">
          Chưa có đơn vị vận hành đang hoạt động, nên chưa tạo được trạm.
        </Notice>
      )}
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
      <div>
        <Button
          type="button"
          size="compact-sm"
          variant="default"
          aria-expanded={showMap}
          onClick={() => setShowMap((x) => !x)}
        >
          {showMap ? 'Ẩn bản đồ' : 'Chọn trên bản đồ'}
        </Button>
      </div>
      {showMap && (
        <MapPicker
          value={typedPoint(v)}
          onPick={(latitude, longitude) =>
            set({ latitude: String(latitude), longitude: String(longitude) })
          }
        />
      )}
      <Checkbox
        label="Chỉ phục vụ xe VinFast"
        checked={v.vinfast_only}
        onChange={(e) => set({ vinfast_only: e.currentTarget.checked })}
      />
      <OrderList order={order} models={models} error={errors.order} />
      <AccountFields
        value={account}
        errors={accountErrors}
        onChange={(p) => setAccount((x) => ({ ...x, ...p }))}
      />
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
  const models = useListChargePointModelsQuery({ active: true }).data?.items;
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
      <p className="muted small">{site.site_name}</p>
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
  account,
  onClose,
}: {
  result: ProvisionSiteResult;
  /** T210: step 2 of "Tạo trạm" (attach the Operator account); absent for "Thêm trụ". */
  account?: AccountOutcome | undefined;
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
          Trạm <b>{result.site.site_code}</b> · {result.site.site_name}
        </p>
        {account?.ok && (
          <p>
            Tài khoản Operator: <b>{account.email}</b> ({STAFF_ROLE[account.staff_role]})
            {account.created && (
              <span className="muted small">
                {' '}
                · Giao mật khẩu ban đầu cho người dùng ngoài hệ thống
              </span>
            )}
          </p>
        )}
        {account && !account.ok && (
          <Notice tone="warn">
            Trạm đã tạo nhưng chưa gắn được tài khoản Operator: {account.reason}. Gắn lại ở trang
            trạm.
          </Notice>
        )}
        {cps.length > 0 && (
          <>
            <Notice tone="error">
              Mật khẩu chỉ hiện một lần — tải xuống hoặc chép lại trước khi đóng hộp thoại này.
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
            {result.simulator_available && cps.some((c) => c.simulator_pending) && (
              <Notice tone="ok">
                Chờ kết nối trên simulator:{' '}
                {cps
                  .filter((c) => c.simulator_pending)
                  .map((c) => c.display_code)
                  .join(', ')}
                . Dùng mật khẩu từng trụ để kết nối.
              </Notice>
            )}
            {result.simulator_available && cps.some((c) => c.simulator_pending === false) && (
              <Notice tone="warn">
                Simulator chưa xác nhận:{' '}
                {cps
                  .filter((c) => c.simulator_pending === false)
                  .map((c) => c.display_code)
                  .join(', ')}
                . Trụ đã được tạo. Kiểm tra serial trên simulator trước khi kết nối.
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
          {cps.length > 0 && (
            <Button
              type="button"
              variant="default"
              leftSection={<IconDownload size={16} aria-hidden="true" />}
              onClick={() =>
                saveFile(credentialsFile(result.site, cps), credentialsFileName(result.site))
              }
            >
              Tải xuống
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
  const [showMap, setShowMap] = useState(false);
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
      size={760}
      scrollBodyHeight="min(65dvh, 620px)"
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
      <div>
        <Button
          type="button"
          size="compact-sm"
          variant="default"
          aria-expanded={showMap}
          onClick={() => setShowMap((x) => !x)}
        >
          {showMap ? 'Ẩn bản đồ' : 'Chọn trên bản đồ'}
        </Button>
      </div>
      {showMap && (
        <MapPicker
          value={typedPoint(v)}
          onPick={(latitude, longitude) =>
            set({ latitude: String(latitude), longitude: String(longitude) })
          }
        />
      )}
      <Checkbox
        label="Chỉ phục vụ xe VinFast"
        checked={v.vinfast_only}
        onChange={(e) => set({ vinfast_only: e.currentTarget.checked })}
      />
      <FieldError message={server} />
    </ConfirmDialog>
  );
}
