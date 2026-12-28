/**
 * Screen 29 "Sổ đăng ký trụ", now the "Sổ đăng ký" tab of the Admin "Trụ sạc" page
 * (AdminChargePointsPage; the page owns the header and its "Đăng ký trụ" button) (admin only, T173, WF-05 phương án A): every registered charge point
 * of the platform with its model, firmware, rated power, warranty and lifecycle; searched by
 * serial, code or model, filtered by lifecycle and paged. "Đăng ký trụ" takes the serial, a model
 * from the catalog and the site; the charge point stays `registered` with no password until the
 * operator activates it on screen 19. The printed code is issued at activation.
 * "Chờ kích hoạt" shows only charge points not activated yet.
 * T196 (UC-ADM-05): the "Sạc miễn phí" column has one button per onboarded charge point (not
 * registered, not decommissioned): "Đặt mã" when no free-vend idTag is set, "Sửa mã" when one is.
 * The code itself is never shown in the table, only in the dialog the button opens.
 * T226: each serial links to the Admin charge point page; filter by station; "Xóa lọc"; "Hủy
 * đăng ký" (with a reason) on charge points never activated (T225: registered → decommissioned).
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Loader, Table } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';
import { Controller, useForm } from 'react-hook-form';
import type { ChargePointLifecycle, RegistryChargePoint } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useDebounced } from '../../core/search/search';
import { Field, FieldError } from '../../components/Field';
import {
  REGISTRY_PAGE_SIZE,
  useAdminRegistryQuery,
  useChangeChargePointSiteMutation,
  useRegisterDeviceMutation,
  useSetFreeVendTagMutation,
  type ApiError,
} from '../../core/api/api';
import { LIFECYCLE } from '../../features/chargePoints/format';
import { LifecycleDialog } from '../../features/chargePoints/LifecycleDialog';
import { FREE_VEND_TAG, freeVendError, registryError } from '../../features/registry/format';
import { ModelPicker } from '../../features/chargePointModels/ModelPicker';
import { SitePicker } from '../../features/sites/SitePicker';
import {
  registerSchema,
  type RegisterForm,
  type RegisterValues,
} from '../../features/registry/schema';
import { SiteFilter } from '../../features/filters/RemoteFilters';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { ClearFiltersButton, FilterBar, SearchInput, SelectFilter } from '../../ui/FilterBar';
import { Notice, type Note } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { QueueSwitch } from '../../ui/QueueSwitch';
import { StatusBadge } from '../../ui/StatusBadge';
import { SortTh, useSort } from '../../ui/sort';

/** Columns the API can sort by. */
const SORT_COLUMNS = [
  'serial_number',
  'display_code',
  'model',
  'rated_power_kw',
  'warranty_until',
  'lifecycle',
  'site_name',
  'created_at',
];

const LIFECYCLE_TONE: Record<ChargePointLifecycle, string> = {
  registered: 'muted',
  awaiting_connection: 'major',
  in_service: '',
  disabled: 'major',
  decommissioned: 'muted',
};

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');
const dash = <span className="muted">—</span>;

/** "Đăng ký trụ" (react-hook-form + zod, D43): each invalid field shows its message beneath it. */
function RegisterDialog({
  onDone,
  onCancel,
}: {
  onDone: (t: string) => void;
  onCancel: () => void;
}) {
  const [registerDevice, { isLoading }] = useRegisterDeviceMutation();
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<RegisterForm, unknown, RegisterValues>({
    resolver: zodResolver(registerSchema),
    mode: 'onTouched',
    defaultValues: { serial_number: '', model_code: '', site_id: '' },
  });

  async function onValid(v: RegisterValues) {
    const res = await registerDevice({
      serial_number: v.serial_number,
      model_code: v.model_code,
      site_id: Number(v.site_id),
    });
    if ('error' in res) {
      const code = (res.error as ApiError).code;
      const field =
        code === 'serial_already_registered'
          ? 'serial_number'
          : code === 'unknown_model'
            ? 'model_code'
            : code === 'site_not_found' || code === 'site_suspended'
              ? 'site_id'
              : 'root.server';
      return setError(field, { type: 'server', message: registryError(res.error) });
    }
    const site = res.data.site;
    onDone(
      `Đã đăng ký trụ ${v.serial_number} (${v.model_code})` +
        (site ? ` về trạm ${site.site_code} · ${site.site_name}` : '') +
        '. Nhân viên vận hành kích hoạt trụ ở màn "Kích hoạt trụ" để nhận mật khẩu và mã in trên trụ.',
    );
  }

  return (
    <ConfirmDialog
      title="Đăng ký trụ sạc"
      confirmLabel="Đăng ký"
      busy={isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      <Field label="Số seri" error={errors.serial_number?.message}>
        {(a11y) => (
          <input
            {...a11y}
            {...register('serial_number')}
            className="input"
            maxLength={40}
            placeholder="Số seri in trên trụ"
          />
        )}
      </Field>
      <Controller
        control={control}
        name="model_code"
        render={({ field }) => (
          <ModelPicker
            value={field.value}
            onChange={field.onChange}
            error={errors.model_code?.message}
          />
        )}
      />
      <Controller
        control={control}
        name="site_id"
        render={({ field }) => (
          <SitePicker
            value={field.value}
            onChange={field.onChange}
            error={errors.site_id?.message}
          />
        )}
      />
      <FieldError message={errors.root?.server?.message} />
    </ConfirmDialog>
  );
}

function ChangeSiteDialog({
  cp,
  onCancel,
  onDone,
}: {
  cp: RegistryChargePoint;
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
      title={`Đổi site · ${cp.serial_number}`}
      confirmLabel="Lưu"
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      <SitePicker value={site} onChange={setSite} error={error || undefined} />
    </ConfirmDialog>
  );
}

/** Lifecycles where the charge point has been onboarded, so a free-vend tag can be set (T196). */
const canFreeVend = (cp: RegistryChargePoint) =>
  cp.lifecycle !== 'registered' && cp.lifecycle !== 'decommissioned';

/** UC-ADM-05: set the idTag the charge point sends for a free-vend session; empty turns it off. */
function FreeVendDialog({
  cp,
  onCancel,
  onDone,
}: {
  cp: RegistryChargePoint;
  onCancel: () => void;
  onDone: (text: string) => void;
}) {
  const [tag, setTag] = useState(cp.free_vend_tag ?? '');
  const [error, setError] = useState('');
  const [save, { isLoading }] = useSetFreeVendTagMutation();
  async function submit() {
    const value = tag.trim();
    if (value && !FREE_VEND_TAG.test(value))
      return setError('Mã 1–20 ký tự không dấu, không có khoảng trắng ở đầu hoặc cuối');
    const result = await save({ id: cp.id, body: { free_vend_tag: value || null } });
    if ('error' in result) return setError(freeVendError(result.error));
    onDone(
      value
        ? `Trụ ${cp.serial_number}: phiên bắt đầu bằng mã ${value} từ giờ là sạc miễn phí.`
        : `Đã tắt sạc miễn phí trên trụ ${cp.serial_number}.`,
    );
  }
  return (
    <ConfirmDialog
      title={`Sạc miễn phí · ${cp.serial_number}`}
      confirmLabel="Lưu"
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      <p className="muted small">
        Mã (idTag) trụ gửi khi sạc miễn phí, ví dụ HMI-FREEVEND. Phiên dùng mã này không tính tiền
        (BR-P08). Chỉ áp cho phiên bắt đầu sau khi lưu. Để trống để tắt.
      </p>
      <Field label="Mã sạc miễn phí" error={error}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            maxLength={20}
            value={tag}
            placeholder="Để trống = tắt"
            onChange={(e) => {
              setTag(e.target.value);
              setError('');
            }}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

function RegistryRow({
  cp,
  onChange,
  onFreeVend,
  onUnregister,
}: {
  cp: RegistryChargePoint;
  onChange: () => void;
  onFreeVend: () => void;
  onUnregister: () => void;
}) {
  return (
    <Table.Tr aria-label={`Trụ ${cp.serial_number}`}>
      <Table.Td>
        <Link className="cell-title" to={`/admin/charge-points/${cp.id}`}>
          {cp.serial_number}
        </Link>
      </Table.Td>
      <Table.Td>
        {cp.display_code ??
          (cp.lifecycle === 'registered' ? (
            <span className="muted small">Cấp khi kích hoạt</span>
          ) : (
            dash
          ))}
      </Table.Td>
      <Table.Td>
        {cp.model && cp.model_id ? (
          <Link to={`/admin/charge-point-models/${cp.model_id}`}>{cp.model}</Link>
        ) : (
          (cp.model ?? dash)
        )}
        {cp.firmware_version && <div className="muted small">Phần mềm {cp.firmware_version}</div>}
      </Table.Td>
      <Table.Td>{cp.rated_power_kw ?? dash}</Table.Td>
      <Table.Td className="nowrap">
        {cp.warranty_until ? cp.warranty_until.split('-').reverse().join('/') : dash}
      </Table.Td>
      <Table.Td>
        <StatusBadge tone={LIFECYCLE_TONE[cp.lifecycle]}>{LIFECYCLE[cp.lifecycle]}</StatusBadge>
      </Table.Td>
      <Table.Td>
        {cp.site ? (
          <>
            <Link to={`/admin/sites/${cp.site.id}`}>{cp.site.site_name}</Link>
            <div className="muted small">{cp.site.site_code}</div>
          </>
        ) : (
          dash
        )}
      </Table.Td>
      <Table.Td className="nowrap">
        {canFreeVend(cp) ? (
          <Button
            variant="subtle"
            size="compact-sm"
            aria-label={`Sạc miễn phí trụ ${cp.serial_number}`}
            onClick={onFreeVend}
          >
            {cp.free_vend_tag ? 'Sửa mã' : 'Đặt mã'}
          </Button>
        ) : (
          dash
        )}
      </Table.Td>
      <Table.Td className="nowrap">
        {day(cp.created_at)}{' '}
        {cp.lifecycle === 'registered' && (
          <>
            <Button variant="subtle" onClick={onChange}>
              Đổi site
            </Button>
            <Button
              variant="subtle"
              color="danger"
              aria-label={`Hủy đăng ký trụ ${cp.serial_number}`}
              onClick={onUnregister}
            >
              Hủy đăng ký
            </Button>
          </>
        )}
      </Table.Td>
    </Table.Tr>
  );
}

type View = 'all' | 'pending';

export function DeviceRegistryView({
  registering,
  onRegisteringChange,
}: {
  /** "Đăng ký trụ" in the page header opens the dialog. */
  registering: boolean;
  onRegisteringChange: (open: boolean) => void;
}) {
  const [view, setView] = useState<View>('all');
  const [lifecycle, setLifecycle] = useState<ChargePointLifecycle | ''>('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [page, setPage] = useState(1);
  const sort = useSort(SORT_COLUMNS, () => setPage(1));
  const [moving, setMoving] = useState<RegistryChargePoint | null>(null);
  const [freeVend, setFreeVend] = useState<RegistryChargePoint | null>(null);
  const [unregistering, setUnregistering] = useState<RegistryChargePoint | null>(null);
  const [siteId, setSiteId] = useState('');
  const [note, setNote] = useState<Note>(null);
  const shown = view === 'pending' ? 'registered' : lifecycle;
  const { data, error, isLoading } = useAdminRegistryQuery({
    ...(sort.value ? { sort: sort.value } : {}),
    page,
    ...(shown ? { lifecycle: shown } : {}),
    ...(q ? { q } : {}),
    ...(siteId ? { siteId } : {}),
  });
  const pending = useAdminRegistryQuery({ page: 1, lifecycle: 'registered' }).data?.total;
  const total = data?.total ?? 0;
  const pages = pageCount(total, REGISTRY_PAGE_SIZE);
  if (data && page > pages) setPage(pages);

  const first = ((data?.page ?? 1) - 1) * (data?.page_size ?? REGISTRY_PAGE_SIZE) + 1;

  return (
    <>
      <FilterBar>
        <QueueSwitch
          label="Nhóm trụ"
          value={view}
          onChange={(v) => {
            setView(v);
            setPage(1);
          }}
          items={[
            { key: 'all', label: 'Tất cả' },
            {
              key: 'pending',
              label: 'Chờ kích hoạt',
              count: pending,
              countLabel: 'trụ chờ kích hoạt',
            },
          ]}
        />
        <SearchInput
          label="Tìm trụ"
          value={search}
          maxLength={48}
          placeholder="Số seri, mã hiển thị hoặc dòng máy"
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
        />
        <SiteFilter
          value={siteId}
          onChange={(v) => {
            setSiteId(v);
            setPage(1);
          }}
        />
        {view === 'all' && (
          <SelectFilter
            label="Vòng đời"
            value={lifecycle}
            options={[
              ['', 'Tất cả'],
              ...(Object.keys(LIFECYCLE) as ChargePointLifecycle[]).map(
                (l) => [l, LIFECYCLE[l]] as const,
              ),
            ]}
            onChange={(v) => {
              setLifecycle(v);
              setPage(1);
            }}
          />
        )}
        <ClearFiltersButton
          active={!!(search || lifecycle || siteId)}
          onClear={() => {
            setSearch('');
            setLifecycle('');
            setSiteId('');
            setPage(1);
          }}
        />
      </FilterBar>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{registryError(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {q || lifecycle || siteId
            ? 'Không có trụ nào khớp ô tìm kiếm và bộ lọc.'
            : view === 'pending'
              ? 'Không có trụ nào chờ kích hoạt.'
              : 'Chưa có trụ nào được đăng ký.'}
        </EmptyState>
      ) : (
        <DataTable
          minWidth={1160}
          footer={
            <Pager
              first={first}
              last={first + data.items.length - 1}
              total={total}
              page={page}
              pages={pages}
              onPage={setPage}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <SortTh by={sort} column="serial_number">
                Số seri
              </SortTh>
              <SortTh by={sort} column="display_code">
                Mã hiển thị
              </SortTh>
              <SortTh by={sort} column="model">
                Dòng máy / phần mềm
              </SortTh>
              <SortTh by={sort} column="rated_power_kw" first="desc">
                Công suất (kW)
              </SortTh>
              <SortTh by={sort} column="warranty_until">
                Bảo hành đến
              </SortTh>
              <SortTh by={sort} column="lifecycle">
                Vòng đời
              </SortTh>
              <SortTh by={sort} column="site_name">
                Trạm
              </SortTh>
              <Table.Th scope="col">Sạc miễn phí</Table.Th>
              <SortTh by={sort} column="created_at" first="desc">
                Ngày đăng ký
              </SortTh>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((cp) => (
              <RegistryRow
                key={cp.id}
                cp={cp}
                onChange={() => setMoving(cp)}
                onFreeVend={() => {
                  setNote(null);
                  setFreeVend(cp);
                }}
                onUnregister={() => {
                  setNote(null);
                  setUnregistering(cp);
                }}
              />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {moving && (
        <ChangeSiteDialog
          cp={moving}
          onCancel={() => setMoving(null)}
          onDone={() => {
            setMoving(null);
            setNote({ tone: 'ok', text: 'Đã cập nhật trạm được giao.' });
          }}
        />
      )}
      {unregistering && (
        <LifecycleDialog
          chargePointId={unregistering.id}
          label={unregistering.serial_number}
          action="decommission"
          scope="admin"
          registered
          onClose={() => setUnregistering(null)}
          onDone={setNote}
        />
      )}
      {freeVend && (
        <FreeVendDialog
          cp={freeVend}
          onCancel={() => setFreeVend(null)}
          onDone={(text) => {
            setFreeVend(null);
            setNote({ tone: 'ok', text });
          }}
        />
      )}
      {registering && (
        <RegisterDialog
          onDone={(text) => {
            onRegisteringChange(false);
            setNote({ tone: 'ok', text });
          }}
          onCancel={() => onRegisteringChange(false)}
        />
      )}
    </>
  );
}
