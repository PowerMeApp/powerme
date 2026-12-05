import { useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  Button,
  Card,
  Group,
  Loader,
  Modal,
  NumberInput,
  Pagination,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import type { VehicleModelMapping } from '@powerme/shared';
import {
  useAdminVehicleModelDetailQuery,
  useAdminVehicleModelRelatedQuery,
  useAdminVehicleModelStatsQuery,
  useUpdateVehicleModelMutation,
  useVehicleModelMappingMutation,
} from '../../core/api/api';
import { AdminEntityFilter } from '../../features/filters/AdminEntityFilter';
import { VehicleModelDialog } from '../../features/vehicleModels/VehicleModelDialog';
import { vehicleModelError, SOURCE_LABEL } from '../../features/vehicleModels/format';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';
import { Notice } from '../../ui/Notice';

const choices: Record<string, string[]> = {
  connector_type: ['ccs2', 'chademo', 'gbt', 'type2'],
  current: ['ac', 'dc'],
  status: [
    'Available',
    'Preparing',
    'Charging',
    'SuspendedEV',
    'SuspendedEVSE',
    'Finishing',
    'Reserved',
    'Unavailable',
    'Faulted',
  ],
  removed: ['false', 'true'],
  source: ['manufacturer', 'third_party', 'estimate', 'unverified'],
};
const tabs = [
  ['info', 'Thông tin & nguồn'],
  ['connector-types', 'Loại súng'],
  ['compatible-sites', 'Trạm tương thích'],
  ['vehicles', 'Xe đang dùng'],
  ['stats', 'Thống kê sạc'],
  ['spec-events', 'Lịch sử thông số'],
] as const;
const columns: Record<string, [string, string][]> = {
  'connector-types': [
    ['connector_type', 'Loại súng'],
    ['current', 'Dòng điện'],
    ['max_kw', 'Tối đa (kW)'],
  ],
  'compatible-sites': [
    ['site_name', 'Trạm'],
    ['display_code', 'Trụ'],
    ['connector_no', 'Cổng'],
    ['connector_type', 'Loại súng'],
    ['status', 'Trạng thái'],
    ['max_power_kw', 'Trụ (kW)'],
    ['vehicle_max_kw', 'Xe (kW)'],
  ],
  vehicles: [
    ['plate_number', 'Biển số'],
    ['driver_id', 'Mã tài xế'],
    ['is_default', 'Mặc định'],
    ['removed_at', 'Ngày gỡ'],
  ],
  'spec-events': [
    ['occurred_at', 'Thời điểm'],
    ['field', 'Trường'],
    ['before_value', 'Trước'],
    ['after_value', 'Sau'],
    ['source', 'Nguồn'],
    ['actor_id', 'Người sửa'],
  ],
};
function display(value: unknown): string {
  return value == null
    ? '—'
    : typeof value === 'object'
      ? JSON.stringify(value)
      : typeof value === 'boolean'
        ? value
          ? 'Có'
          : 'Không'
        : String(value);
}
function MappingDialog({
  id,
  mapping,
  onClose,
}: {
  id: string;
  mapping: VehicleModelMapping | null;
  onClose: () => void;
}) {
  const [type, setType] = useState(mapping?.connector_type ?? 'ccs2');
  const [power, setPower] = useState<number | string>(mapping?.max_kw ?? '');
  const [write, state] = useVehicleModelMappingMutation();
  const [error, setError] = useState('');
  const current = type === 'type2' ? 'ac' : 'dc';
  return (
    <Modal
      opened
      onClose={onClose}
      title={mapping ? 'Chỉnh sửa ánh xạ loại súng' : 'Thêm ánh xạ loại súng'}
      centered
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setError('');
          try {
            await write({
              id,
              method: mapping ? 'PATCH' : 'POST',
              key: mapping ? `${mapping.connector_type}/${mapping.current}` : undefined,
              body: {
                ...(mapping ? {} : { connector_type: type, current }),
                max_kw: power === '' ? null : Number(power),
              },
            }).unwrap();
            onClose();
          } catch (err) {
            setError(vehicleModelError(err));
          }
        }}
      >
        <Stack>
          <Select
            label="Loại súng"
            data={['ccs2', 'chademo', 'gbt', 'type2']}
            value={type}
            disabled={!!mapping}
            onChange={(v) => v && setType(v as typeof type)}
            allowDeselect={false}
          />
          <TextInput label="Dòng điện" value={current.toUpperCase()} readOnly />
          <NumberInput
            label="Công suất tối đa (kW)"
            description="Để trống khi chưa xác minh; không điền số ước đoán."
            value={power}
            onChange={setPower}
            min={0.01}
            max={1000}
            decimalScale={2}
          />
          {error && <Notice tone="error">{error}</Notice>}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Hủy
            </Button>
            <Button type="submit" loading={state.isLoading}>
              Lưu thay đổi
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
function Collection({ id, tab }: { id: string; tab: string }) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [mapping, setMapping] = useState<VehicleModelMapping | null | undefined>();
  const [remove, setRemove] = useState<VehicleModelMapping | null>(null);
  const [write, state] = useVehicleModelMappingMutation();
  const [error, setError] = useState('');
  const q = new URLSearchParams({
    page: String(page),
    page_size: '20',
    ...Object.fromEntries(
      Object.entries(filters)
        .filter(([, v]) => v)
        .map(([k, v]) => [
          k,
          (k === 'from' || k === 'to') && Number.isFinite(Date.parse(v))
            ? new Date(v).toISOString()
            : v,
        ]),
    ),
  });
  const result = useAdminVehicleModelRelatedQuery({ id, tab, query: q.toString() });
  const fields: Record<string, [string, string][]> = {
    'connector-types': [
      ['connector_type', 'Loại súng'],
      ['current', 'Dòng điện'],
    ],
    'compatible-sites': [
      ['q', 'Tìm trạm / mã trụ'],
      ['site_id', 'Mã trạm'],
      ['charge_point_id', 'Mã trụ'],
      ['status', 'Trạng thái'],
    ],
    vehicles: [
      ['q', 'Biển số'],
      ['driver_id', 'Mã tài xế'],
      ['removed', 'Đã gỡ (true/false)'],
    ],
    'spec-events': [
      ['field', 'Trường thông số'],
      ['source', 'Loại nguồn'],
      ['from', 'Từ'],
      ['to', 'Đến (không gồm)'],
    ],
  };
  return (
    <Card withBorder radius="lg" padding="lg">
      <Stack>
        <Group justify="space-between">
          <Title order={2} size="h4">
            {tabs.find((t) => t[0] === tab)?.[1]}
          </Title>
          {tab === 'connector-types' && (
            <Button onClick={() => setMapping(null)}>Thêm ánh xạ</Button>
          )}
        </Group>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
          {fields[tab]?.map(([key, label]) =>
            ['site_id', 'charge_point_id', 'driver_id'].includes(key) ? (
              <AdminEntityFilter
                key={key}
                kind={key === 'site_id' ? 'site' : key === 'driver_id' ? 'driver' : 'chargePoint'}
                value={filters[key] ?? ''}
                onChange={(v) => {
                  setFilters({ ...filters, [key]: v });
                  setPage(1);
                }}
              />
            ) : choices[key] ? (
              <Select
                key={key}
                label={label}
                clearable
                placeholder="Tất cả"
                value={filters[key] || null}
                data={choices[key]!.map((v) => ({
                  value: v,
                  label: v === 'true' ? 'Đã gỡ' : v === 'false' ? 'Đang dùng' : v.toUpperCase(),
                }))}
                onChange={(v) => {
                  setFilters({ ...filters, [key]: v ?? '' });
                  setPage(1);
                }}
              />
            ) : (
              <TextInput
                key={key}
                label={label}
                type={key === 'from' || key === 'to' ? 'datetime-local' : 'text'}
                value={filters[key] ?? ''}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setFilters({ ...filters, [key]: v });
                  setPage(1);
                }}
              />
            ),
          )}
        </SimpleGrid>
        {result.isFetching && <Loader size="sm" />}
        {(error || result.isError) && (
          <Notice tone="error">
            {error || 'Không tải được dữ liệu.'}
            <Button variant="subtle" onClick={() => void result.refetch()}>
              Thử lại
            </Button>
          </Notice>
        )}
        {!result.isFetching && result.currentData && (
          <>
            <Table.ScrollContainer minWidth={600}>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    {columns[tab]?.map(([key, label]) => (
                      <Table.Th key={key}>{label}</Table.Th>
                    ))}
                    {tab === 'connector-types' && <Table.Th>Thao tác</Table.Th>}
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {result.currentData.items.map((r, i) => (
                    <Table.Tr
                      key={String(
                        r.id ??
                          r.connector_id ??
                          r.vehicle_id ??
                          `${r.connector_type}/${r.current}/${i}`,
                      )}
                    >
                      {columns[tab]?.map(([key]) => (
                        <Table.Td key={key} style={{ overflowWrap: 'anywhere', maxWidth: 280 }}>
                          {key === 'display_code' ? (
                            <Link to={`/admin/sites/${r.site_id}`}>
                              {display(r[key])} · Xem tại trạm
                            </Link>
                          ) : key === 'site_name' ? (
                            <Link to={`/admin/sites/${r.site_id}`}>{display(r[key])}</Link>
                          ) : key === 'occurred_at' || key === 'removed_at' ? (
                            r[key] ? (
                              new Date(String(r[key])).toLocaleString('vi-VN')
                            ) : (
                              '—'
                            )
                          ) : key === 'source' ? (
                            <Stack gap={4}>
                              <Text size="sm">
                                {
                                  SOURCE_LABEL[
                                    (r.source as { type: keyof typeof SOURCE_LABEL }).type
                                  ]
                                }
                              </Text>
                              {(r.source as { url?: string }).url && (
                                <a
                                  href={(r.source as { url: string }).url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  Xem nguồn
                                </a>
                              )}
                            </Stack>
                          ) : key === 'before_value' || key === 'after_value' ? (
                            <details>
                              <summary>Xem giá trị</summary>
                              <pre>{JSON.stringify(r[key], null, 2)}</pre>
                            </details>
                          ) : (
                            display(r[key])
                          )}
                        </Table.Td>
                      ))}
                      {tab === 'connector-types' && (
                        <Table.Td>
                          <Group>
                            <Button
                              size="xs"
                              variant="light"
                              onClick={() => setMapping(r as unknown as VehicleModelMapping)}
                            >
                              Sửa
                            </Button>
                            <Button
                              size="xs"
                              variant="subtle"
                              color="red"
                              onClick={() => setRemove(r as unknown as VehicleModelMapping)}
                            >
                              Xóa
                            </Button>
                          </Group>
                        </Table.Td>
                      )}
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
            {result.currentData.total === 0 && <Text c="dimmed">Không có dữ liệu phù hợp.</Text>}
            <Group justify="space-between">
              <Text size="sm">{result.currentData.total} kết quả</Text>
              <Pagination
                value={page}
                onChange={setPage}
                total={Math.max(1, Math.ceil(result.currentData.total / 20))}
              />
            </Group>
          </>
        )}
        {mapping !== undefined && (
          <MappingDialog id={id} mapping={mapping} onClose={() => setMapping(undefined)} />
        )}
        <Modal
          closeButtonProps={{ 'aria-label': 'Đóng' }}
          opened={!!remove}
          closeOnClickOutside={!state.isLoading}
          closeOnEscape={!state.isLoading}
          onClose={() => {
            if (!state.isLoading) setRemove(null);
          }}
          title="Xóa ánh xạ loại súng"
          centered
        >
          <Stack>
            {error && <Notice tone="error">{error}</Notice>}
            <Text>
              Xóa {remove?.connector_type.toUpperCase()} / {remove?.current.toUpperCase()} khỏi mẫu
              xe? Thay đổi ảnh hưởng việc lọc trạm tương thích.
            </Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setRemove(null)}>
                Hủy
              </Button>
              <Button
                color="red"
                loading={state.isLoading}
                onClick={async () => {
                  if (!remove) return;
                  try {
                    await write({
                      id,
                      method: 'DELETE',
                      key: `${remove.connector_type}/${remove.current}`,
                    }).unwrap();
                    setRemove(null);
                  } catch (e) {
                    setError(vehicleModelError(e));
                  }
                }}
              >
                Xóa ánh xạ
              </Button>
            </Group>
          </Stack>
        </Modal>
      </Stack>
    </Card>
  );
}
function Stats({ id }: { id: string }) {
  const [dates, setDates] = useState({ from: '', to: '' });
  const q = new URLSearchParams(
    Object.fromEntries(
      Object.entries(dates)
        .filter(([, v]) => v)
        .map(([k, v]) => [k, Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : v]),
    ),
  );
  const r = useAdminVehicleModelStatsQuery({ id, query: q.toString() });
  return (
    <Stack>
      <Group>
        {(['from', 'to'] as const).map((k) => (
          <TextInput
            key={k}
            type="datetime-local"
            label={k === 'from' ? 'Từ' : 'Đến (không gồm)'}
            value={dates[k]}
            onChange={(e) => setDates({ ...dates, [k]: e.currentTarget.value })}
          />
        ))}
      </Group>
      {r.isError ? (
        <Notice tone="error">Không tải được thống kê.</Notice>
      ) : r.isFetching ? (
        <Loader />
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {Object.entries(r.currentData ?? {}).map(([k, v]) => (
            <Card withBorder key={k}>
              <Text c="dimmed">
                {
                  {
                    sessions_total: 'Tổng phiên',
                    measured_sessions: 'Phiên đủ số đo',
                    average_kwh: 'Điện năng trung bình (kWh)',
                    average_power_kw: 'Công suất trung bình theo phiên (kW)',
                  }[k]
                }
              </Text>
              <Text fw={600}>
                {v === null
                  ? 'Chưa đủ dữ liệu'
                  : Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}
              </Text>
            </Card>
          ))}
        </SimpleGrid>
      )}
      <Text size="sm" c="dimmed">
        Công suất trung bình = tổng điện năng / tổng thời lượng của các phiên có công tơ hợp lệ;
        không phải công suất tức thời.
      </Text>
    </Stack>
  );
}
export function VehicleModelDetailPage() {
  const { id = '' } = useParams();
  const r = useAdminVehicleModelDetailQuery(id);
  const [tab, setTab] = useState('info');
  const [edit, setEdit] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [update, state] = useUpdateVehicleModelMutation();
  const [error, setError] = useState('');
  const m = r.currentData;
  if (r.isError)
    return (
      <Notice tone="error">
        Không tải được mẫu xe. <Link to="/admin/vehicle-models">Về danh sách</Link>
      </Notice>
    );
  if (!m) return <Loader />;
  return (
    <Stack gap="lg">
      <PageHeader
        crumbs={[
          { label: 'Mẫu xe', to: '/admin/vehicle-models' },
          { label: `${m.brand} ${m.model_name}` },
        ]}
        title={`${m.brand} ${m.model_name}`}
        badges={
          <StatusBadge tone={m.is_active ? 'ok' : 'muted'}>
            {m.is_active ? 'Đang hiển thị' : 'Đã ẩn'}
          </StatusBadge>
        }
        actions={
          <>
            <Button
              variant="default"
              onClick={() => {
                setError('');
                setConfirm(true);
              }}
            >
              {m.is_active ? 'Ẩn mẫu xe' : 'Hiện mẫu xe'}
            </Button>
            <Button onClick={() => setEdit(true)}>Sửa thông tin</Button>
          </>
        }
      />
      <Card withBorder radius="lg">
        <Group gap="xl">
          <Text>
            Pin:{' '}
            <b>{m.battery_capacity_kwh == null ? 'Chưa có' : `${m.battery_capacity_kwh} kWh`}</b>
          </Text>
          <Text>
            Tầm hoạt động: <b>{display(m.rated_range_km)} km</b>
          </Text>
          <Text>
            DC: <b>{display(m.max_dc_kw)} kW</b>
          </Text>
          <Text>
            AC: <b>{display(m.max_ac_kw)} kW</b>
          </Text>
        </Group>
      </Card>
      <Notice tone="info">Ẩn mẫu xe chỉ ngăn thêm mới; xe đã có vẫn sử dụng.</Notice>
      {error && <Notice tone="error">{error}</Notice>}
      <Tabs value={tab} onChange={(v) => v && setTab(v)} keepMounted={false}>
        <Tabs.List>
          {tabs.map(([key, label]) => (
            <Tabs.Tab key={key} value={key}>
              {label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value={tab} pt="lg">
          {tab === 'info' ? (
            <Card withBorder radius="lg">
              <Stack>
                <Title order={2} size="h4">
                  Thông tin & nguồn
                </Title>
                <Text>Nguồn: {SOURCE_LABEL[m.spec_source]}</Text>
                {m.spec_source_url && (
                  <a href={m.spec_source_url} target="_blank" rel="noopener noreferrer">
                    Xem nguồn thông số
                  </a>
                )}
                <Text>{m.spec_source_note || 'Chưa có ghi chú nguồn.'}</Text>
                <Text>
                  Cập nhật:{' '}
                  {m.specs_updated_at
                    ? new Date(m.specs_updated_at).toLocaleString('vi-VN')
                    : 'Chưa xác minh'}{' '}
                  · {m.specs_updated_by_name ?? '—'}
                </Text>
                <Text>Xe đang dùng: {m.vehicles_in_use}</Text>
              </Stack>
            </Card>
          ) : tab === 'stats' ? (
            <Stats id={id} />
          ) : (
            <Collection key={`${id}/${tab}`} id={id} tab={tab} />
          )}
        </Tabs.Panel>
      </Tabs>
      {edit && (
        <VehicleModelDialog
          model={m}
          onDone={() => setEdit(false)}
          onCancel={() => setEdit(false)}
        />
      )}
      <Modal
        closeButtonProps={{ 'aria-label': 'Đóng' }}
        opened={confirm}
        closeOnClickOutside={!state.isLoading}
        closeOnEscape={!state.isLoading}
        onClose={() => {
          if (!state.isLoading) setConfirm(false);
        }}
        title={m.is_active ? 'Ẩn mẫu xe' : 'Hiện mẫu xe'}
        centered
      >
        <Stack>
          {error && <Notice tone="error">{error}</Notice>}
          <Text>
            {m.is_active
              ? 'Xe đã có vẫn được sử dụng và giữ lịch sử sạc.'
              : 'Mẫu xe sẽ xuất hiện khi tài xế thêm xe.'}
          </Text>
          <Button
            loading={state.isLoading}
            onClick={async () => {
              try {
                await update({ id, is_active: !m.is_active }).unwrap();
                setConfirm(false);
              } catch (e) {
                setError(vehicleModelError(e));
              }
            }}
          >
            Xác nhận
          </Button>
        </Stack>
      </Modal>
    </Stack>
  );
}
