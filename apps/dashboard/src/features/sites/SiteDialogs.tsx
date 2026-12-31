/**
 * "Trạm & trụ" dialogs (QA-25): create a site with an order of charge points by catalog model,
 * add charge points to a site, edit a site (T207), and the result listing the new charge points.
 * WF-05 option A: the new charge points are only registered (no printed code, no password); the
 * Operator activates each on screen 19 ("Kích hoạt trụ"), which issues both.
 * "Tạo trạm" is its own page (pages/admin/AdminSiteCreatePage.tsx); it reuses LocationFields
 * and OrderList from here.
 * T210 → T246: "Tạo trạm" also assigns the station's Operator account (OperatorAccount.tsx) after the
 * site is created; if that fails the site and its charge points still show, with a warning.
 */
import { Button, Group, Modal, Stack, Table } from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { AdminSite, ProvisionSiteResult, UpdateSiteRequest } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { LIFECYCLE } from '../chargePoints/format';
import { Field, FieldError } from '../../components/Field';
import {
  useAddSiteChargePointsMutation,
  useReversePlaceQuery,
  useUpdateAdminSiteMutation,
} from '../../core/api/api';
import { useDebounced } from '../../core/search/search';
import { vietmapTileKey } from '../../core/config/env';
import { Notice } from '../../ui/Notice';
import type { MapFailure } from '../chargePoints/ChargePointMap';
import { ModelPicker } from '../chargePointModels/ModelPicker';
import { AddressAutocomplete } from './AddressAutocomplete';
import {
  MAX_ADDRESS,
  MAX_CHARGE_POINTS,
  MAX_SITE_NAME,
  orderTotal,
  parseOrder,
  parsePoint,
  roundCoordText,
  siteError,
  validateSite,
  type OrderRow,
  type SiteFormErrors,
  type SiteFormValues,
} from './format';
import type { AccountOutcome } from './OperatorAccount';

const SiteLocationPicker = lazy(() => import('./SiteLocationPicker'));

/** Both coordinate fields as numbers in range, or null. */
export function typedPoint(v: SiteFormValues): { latitude: number; longitude: number } | null {
  const lat = Number(v.latitude.trim().replace(',', '.'));
  const lng = Number(v.longitude.trim().replace(',', '.'));
  if (!v.latitude.trim() || !v.longitude.trim() || !Number.isFinite(lat) || !Number.isFinite(lng))
    return null;
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { latitude: lat, longitude: lng } : null;
}

type Place = { address: string; latitude: number; longitude: number };

/** The map picker under the coordinate fields, or why there is no map. */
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
        Bấm vào bản đồ hoặc kéo ghim để đặt vị trí; kéo bản đồ để di chuyển; nút + / − để phóng to
        thu nhỏ.
      </p>
    </Suspense>
  );
}

/**
 * "Địa chỉ" with Vietmap suggestions, Vĩ độ / Kinh độ, and the map picker. A picked suggestion
 * fills all three and moves the pin; a click on the map sets the coordinates only.
 */
export function LocationFields({
  value: v,
  errors,
  onChange: set,
}: {
  value: SiteFormValues;
  errors: SiteFormErrors;
  onChange: (patch: Partial<SiteFormValues>) => void;
}) {
  // The address follows the pin only after the user moves it (typed or map); not on open, and not
  // when the pin came from a picked suggestion (that already has its address).
  const [follow, setFollow] = useState(false);
  const point = typedPoint(v);
  // Debounce a string: typedPoint returns a new object on every render.
  const pointKey = point ? `${point.latitude},${point.longitude}` : '';
  const key = useDebounced(pointKey, 400);
  const [lat, lng] = key.split(',').map(Number);
  const reverse = useReversePlaceQuery(
    { latitude: lat ?? 0, longitude: lng ?? 0 },
    { skip: !follow || !key },
  );
  const nearest = reverse.currentData?.items[0]?.display;
  const [applied, setApplied] = useState<string>();
  useEffect(() => {
    if (follow && key && key === pointKey && nearest && applied !== key) {
      setApplied(key);
      set({ address: nearest.slice(0, MAX_ADDRESS) });
    }
  }, [follow, key, pointKey, nearest, applied, set]);
  const moveTo = (patch: Partial<SiteFormValues>) => {
    setFollow(true);
    set(patch);
  };
  /** A picked suggestion: address and both coordinates; the address is the place's own. */
  const applyPlace = (p: Place) => {
    setFollow(false);
    set({
      address: p.address.slice(0, MAX_ADDRESS),
      latitude: String(p.latitude),
      longitude: String(p.longitude),
    });
  };
  /** Pasted "lat, lng" in any of the fields fills both coordinates (the address follows the pin). */
  const pastedPoint = (text: string) => {
    const p = parsePoint(text);
    if (p) moveTo({ latitude: String(p.latitude), longitude: String(p.longitude) });
    return !!p;
  };
  const coordProps = (field: 'latitude' | 'longitude') => ({
    value: v[field],
    onChange: (e: { currentTarget: HTMLInputElement }) => {
      const text = e.currentTarget.value;
      if (!pastedPoint(text)) moveTo({ [field]: text });
    },
    onBlur: () => {
      const rounded = roundCoordText(v[field]);
      if (rounded !== v[field]) moveTo({ [field]: rounded });
    },
  });
  return (
    <>
      <AddressAutocomplete
        label="Địa chỉ (tuỳ chọn)"
        value={v.address}
        error={errors.address}
        maxLength={MAX_ADDRESS + 10}
        near={point}
        note={
          reverse.isFetching
            ? 'Đang lấy địa chỉ theo vị trí ghim…'
            : follow && applied === key && nearest
              ? 'Địa chỉ lấy theo vị trí ghim; sửa lại nếu cần.'
              : undefined
        }
        onChange={(address) => {
          if (pastedPoint(address)) return set({ address: '' });
          setFollow(false);
          set({ address });
        }}
        onResolved={applyPlace}
      />
      <div className="order-coords">
        <Field label="Vĩ độ (tuỳ chọn)" error={errors.latitude}>
          {(a11y) => (
            <input
              {...a11y}
              className="input"
              inputMode="decimal"
              placeholder="10.7769"
              {...coordProps('latitude')}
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
              {...coordProps('longitude')}
            />
          )}
        </Field>
      </div>
      {/* The map always shows, on "Tạo trạm" and in "Sửa trạm" (Nghĩa 31/12). */}
      <MapPicker
        value={typedPoint(v)}
        onPick={(latitude, longitude) =>
          moveTo({ latitude: String(latitude), longitude: String(longitude) })
        }
      />
    </>
  );
}

export function useOrder() {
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
export function OrderList({
  order,
  error,
}: {
  order: ReturnType<typeof useOrder>;
  error?: string | undefined;
}) {
  const total = orderTotal(order.rows);
  return (
    <fieldset className="connectors" aria-label="Danh sách trụ theo model">
      <legend>Trụ theo model</legend>
      {order.rows.map((r, i) => (
        <div className="order-row" key={r.key}>
          <ModelPicker
            label={`Model dòng ${i + 1}`}
            value={r.model_code}
            onChange={(model_code) => order.change(r.key, { model_code })}
          />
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
        </div>
      ))}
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
      <OrderList order={order} error={error} />
    </ConfirmDialog>
  );
}

/** The new charge points, to be activated by the Operator on screen 19. */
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
  const title = cps.length
    ? `Đã đăng ký ${cps.length} trụ cho trạm ${result.site.site_code}`
    : `Đã tạo trạm ${result.site.site_code}`;
  return (
    <Modal
      opened
      onClose={onClose}
      title={title}
      size={720}
      classNames={{ title: 'dialog-title', body: 'dialog-body' }}
    >
      <Stack gap="md">
        <p>
          Trạm <b>{result.site.site_code}</b> · {result.site.site_name}
        </p>
        {account?.ok && (
          <p>
            Nhân viên phụ trách: <b>{account.email}</b>
            {account.created && (
              <span className="muted small">
                {' '}
                · Đã gửi email kèm họ tên, vai trò và mật khẩu ban đầu cho người dùng
              </span>
            )}
          </p>
        )}
        {account && !account.ok && (
          <Notice tone="warn">
            Trạm đã tạo nhưng chưa gán được nhân viên vận hành: {account.reason}. Gán lại ở trang
            trạm hoặc màn Gán trạm.
          </Notice>
        )}
        {cps.length > 0 && (
          <>
            <Notice tone="info">
              Trụ ở trạng thái &quot;Đã đăng ký&quot;. Đơn vị vận hành kích hoạt từng trụ ở mục
              &quot;Chờ kích hoạt&quot; của trang Trụ sạc; lúc đó mới có mã in và mật khẩu kết nối.
            </Notice>
            <div className="table-scroll">
              <Table aria-label="Trụ vừa đăng ký">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th scope="col">Serial</Table.Th>
                    <Table.Th scope="col">Model</Table.Th>
                    <Table.Th scope="col">Trạng thái</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {cps.map((c) => (
                    <Table.Tr key={c.charge_point_id} aria-label={`Trụ ${c.serial_number}`}>
                      <Table.Td className="cell-title nowrap">{c.serial_number}</Table.Td>
                      <Table.Td className="nowrap">{c.model_code}</Table.Td>
                      <Table.Td>{LIFECYCLE[c.lifecycle]}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </div>
          </>
        )}
        <Group justify="flex-end" gap="sm">
          <Button color="teal" onClick={onClose}>
            Đóng
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/**
 * "Sửa trạm" (T207): name, address and coordinates. The site code is shown but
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
      <LocationFields value={v} errors={errors} onChange={set} />
      <FieldError message={server} />
    </ConfirmDialog>
  );
}
