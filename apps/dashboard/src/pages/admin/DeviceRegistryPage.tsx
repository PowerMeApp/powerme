/**
 * Device registry (admin only): every registered charge point of the platform with its model,
 * firmware, rated power, warranty and lifecycle; searched by serial, code or model, filtered by
 * lifecycle and paged. "Chờ đưa vào vận hành" shows only serials not onboarded yet. "Đăng ký trụ"
 * adds a serial, after which an operator can onboard it. Registered rows cannot be edited here.
 * T196 (UC-ADM-05): the "Sạc miễn phí" column has one button per onboarded charge point (not
 * registered, not decommissioned): "Đặt mã" when no free-vend idTag is set, "Sửa mã" when one is.
 * The code itself is never shown in the table, only in the dialog the button opens.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Loader, Table } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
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
  useListAdminSitesQuery,
  useListChargePointModelsQuery,
  type ApiError,
} from '../../core/api/api';
import { LIFECYCLE } from '../../features/chargePoints/format';
import { FREE_VEND_TAG, freeVendError, registryError } from '../../features/registry/format';
import {
  registerSchema,
  type RegisterForm,
  type RegisterValues,
} from '../../features/registry/schema';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput, SelectFilter } from '../../ui/FilterBar';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import { QueueSwitch } from '../../ui/QueueSwitch';
import { StatusBadge } from '../../ui/StatusBadge';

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
  const sites = useListAdminSitesQuery();
  const models = useListChargePointModelsQuery();
  const [registerDevice, { isLoading }] = useRegisterDeviceMutation();
  const {
    register,
    handleSubmit,
    setError,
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
      const taken = (res.error as ApiError).code === 'serial_already_registered';
      return setError(taken ? 'serial_number' : 'root.server', {
        type: 'server',
        message: registryError(res.error),
      });
    }
    onDone(`Đã đăng ký trụ ${v.serial_number}, đơn vị vận hành có thể đưa trụ này vào vận hành`);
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
      <Field label="Model Ruihua" error={errors.model_code?.message}>
        {(props) => (
          <select {...props} {...register('model_code')}>
            <option value="">Chọn model</option>
            {models.data?.items.map((m) => (
              <option key={m.code} value={m.code}>
                {m.code}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Trạm được giao" error={errors.site_id?.message}>
        {(props) => (
          <select {...props} {...register('site_id')}>
            <option value="">Chọn trạm</option>
            {sites.data?.items.map((s) => (
              <option key={s.site_id} value={s.site_id}>
                {s.site_code} · {s.site_name}
              </option>
            ))}
          </select>
        )}
      </Field>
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
  const sites = useListAdminSitesQuery();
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
      <Field label="Trạm được giao" error={error}>
        {(props) => (
          <select {...props} value={site} onChange={(e) => setSite(e.target.value)}>
            <option value="">Chọn trạm</option>
            {sites.data?.items.map((s) => (
              <option key={s.site_id} value={s.site_id}>
                {s.site_code} · {s.site_name}
              </option>
            ))}
          </select>
        )}
      </Field>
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
}: {
  cp: RegistryChargePoint;
  onChange: () => void;
  onFreeVend: () => void;
}) {
  return (
    <Table.Tr aria-label={`Trụ ${cp.serial_number}`}>
      <Table.Td className="cell-title">{cp.serial_number}</Table.Td>
      <Table.Td>{cp.display_code ?? dash}</Table.Td>
      <Table.Td>
        {cp.model ?? dash}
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
        {cp.operator ? (
          <>
            {cp.operator.legal_name}
            {cp.site && (
              <div className="muted small">
                {cp.site.site_code} · {cp.site.site_name}
              </div>
            )}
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
          <Button variant="subtle" onClick={onChange}>
            Đổi site
          </Button>
        )}
      </Table.Td>
    </Table.Tr>
  );
}

type View = 'all' | 'pending';

export function DeviceRegistryPage() {
  const [view, setView] = useState<View>('all');
  const [lifecycle, setLifecycle] = useState<ChargePointLifecycle | ''>('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [page, setPage] = useState(1);
  const [moving, setMoving] = useState<RegistryChargePoint | null>(null);
  const [freeVend, setFreeVend] = useState<RegistryChargePoint | null>(null);
  const [dialog, setDialog] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const shown = view === 'pending' ? 'registered' : lifecycle;
  const { data, error, isLoading } = useAdminRegistryQuery({
    page,
    ...(shown ? { lifecycle: shown } : {}),
    ...(q ? { q } : {}),
  });
  const pending = useAdminRegistryQuery({ page: 1, lifecycle: 'registered' }).data?.total;
  const total = data?.total ?? 0;
  const pages = pageCount(total, REGISTRY_PAGE_SIZE);
  if (data && page > pages) setPage(pages);

  const first = ((data?.page ?? 1) - 1) * (data?.page_size ?? REGISTRY_PAGE_SIZE) + 1;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Sổ đăng ký trụ' }]}
        title="Sổ đăng ký trụ"
        actions={
          <Button
            leftSection={<IconPlus size={16} aria-hidden="true" />}
            onClick={() => {
              setNote(null);
              setDialog(true);
            }}
          >
            Đăng ký trụ
          </Button>
        }
      />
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
              label: 'Chờ đưa vào vận hành',
              count: pending,
              countLabel: 'trụ chờ đưa vào vận hành',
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
      </FilterBar>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{registryError(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {q || lifecycle
            ? 'Không có trụ nào khớp ô tìm kiếm và bộ lọc.'
            : view === 'pending'
              ? 'Không có trụ nào chờ đưa vào vận hành.'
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
              <Table.Th scope="col">Số seri</Table.Th>
              <Table.Th scope="col">Mã hiển thị</Table.Th>
              <Table.Th scope="col">Dòng máy / phần mềm</Table.Th>
              <Table.Th scope="col">Công suất (kW)</Table.Th>
              <Table.Th scope="col">Bảo hành đến</Table.Th>
              <Table.Th scope="col">Vòng đời</Table.Th>
              <Table.Th scope="col">Đơn vị vận hành / trạm</Table.Th>
              <Table.Th scope="col">Sạc miễn phí</Table.Th>
              <Table.Th scope="col">Ngày đăng ký</Table.Th>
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
      {dialog && (
        <RegisterDialog
          onDone={(text) => {
            setDialog(false);
            setNote({ tone: 'ok', text });
          }}
          onCancel={() => setDialog(false)}
        />
      )}
    </>
  );
}
