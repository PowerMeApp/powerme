/**
 * Screen 19 "Kích hoạt trụ" (T174, WF-05 phương án A). The admin has already registered each
 * charge point with its serial, catalog model and site. Staff see the registered charge points at
 * their operator's sites, confirm that one is installed, then activate it. The CSMS creates the
 * connectors from the model and returns the OCPP password once. No site, serial or connector is
 * typed here. The password is shown once in a dialog (as for "Cấp lại mật khẩu"), with copy and a
 * .txt download.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button, Loader, Modal, Stack, Table, VisuallyHidden } from '@mantine/core';
import type { RegistryChargePoint } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import { useDebounced } from '../../core/search/search';
import { Credential } from '../../features/chargePoints/Credential';
import { activateError } from '../../features/chargePoints/format';
import {
  ACTIVATION_PAGE_SIZE,
  useActivateChargePointMutation,
  usePendingActivationQuery,
} from '../../core/api/api';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');
const dash = <span className="muted">—</span>;

export function OnboardingPage() {
  const [params] = useSearchParams();
  const [search, setSearch] = useState(params.get('serial') ?? '');
  const q = useDebounced(search.trim());
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<RegistryChargePoint | null>(null);
  const navigate = useNavigate();
  const [activate, { data: result, isLoading, reset, error }] = useActivateChargePointMutation();
  const list = usePendingActivationQuery({
    page,
    pageSize: ACTIVATION_PAGE_SIZE,
    ...(q ? { q } : {}),
  });
  const data = list.currentData;
  const total = data?.total ?? 0;
  const pages = pageCount(total, ACTIVATION_PAGE_SIZE);
  if (data && total > 0 && page > pages) setPage(pages);
  const first = ((data?.page ?? 1) - 1) * (data?.page_size ?? ACTIVATION_PAGE_SIZE) + 1;

  // The password is shown once: closing the tab or reloading while it is on screen asks first.
  useEffect(() => {
    if (!result) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [result]);

  const done = () => {
    reset(); // the password must not stay in the store
    void navigate('/operator/charge-points');
  };

  async function confirm() {
    if (!picked) return;
    const res = await activate(picked.id);
    if (!('error' in res)) setPicked(null);
  }

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Trụ sạc', to: '/operator/charge-points' }, { label: 'Kích hoạt trụ' }]}
        title="Kích hoạt trụ"
        subtitle="Trụ do Admin đăng ký về trạm của đơn vị. Kích hoạt khi trụ đã lắp đặt xong để nhận mật khẩu kết nối."
      />
      <FilterBar>
        <SearchInput
          label="Tìm trụ"
          value={search}
          maxLength={48}
          placeholder="Số seri hoặc model"
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
        />
      </FilterBar>
      {list.isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : list.isError && !data ? (
        <Notice tone="error">Chưa tải được danh sách trụ chờ kích hoạt.</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {q ? 'Không có trụ chờ kích hoạt khớp ô tìm kiếm.' : 'Chưa có trụ chờ kích hoạt.'}
        </EmptyState>
      ) : (
        <DataTable
          label="Trụ chờ kích hoạt"
          minWidth={760}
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
              <Table.Th scope="col">Model</Table.Th>
              <Table.Th scope="col">Công suất</Table.Th>
              <Table.Th scope="col">Trạm</Table.Th>
              <Table.Th scope="col">Ngày đăng ký</Table.Th>
              <Table.Th scope="col">
                <VisuallyHidden>Thao tác</VisuallyHidden>
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((cp) => (
              <Table.Tr key={cp.id} aria-label={`Trụ chờ kích hoạt ${cp.serial_number}`}>
                <Table.Td className="cell-title">{cp.serial_number}</Table.Td>
                <Table.Td>{cp.model ?? dash}</Table.Td>
                <Table.Td className="nowrap">
                  {cp.rated_power_kw === null ? dash : `${cp.rated_power_kw} kW`}
                </Table.Td>
                <Table.Td>
                  {cp.site ? (
                    <>
                      {cp.site.site_name}
                      <div className="muted small">{cp.site.site_code}</div>
                    </>
                  ) : (
                    dash
                  )}
                </Table.Td>
                <Table.Td className="nowrap">{day(cp.created_at)}</Table.Td>
                <Table.Td>
                  <Button
                    size="compact-sm"
                    variant="light"
                    aria-label={`Kích hoạt ${cp.serial_number}`}
                    onClick={() => {
                      reset();
                      setPicked(cp);
                    }}
                  >
                    Kích hoạt
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {picked && (
        <ConfirmDialog
          title="Trụ đã lắp đặt xong tại trạm?"
          confirmLabel="Kích hoạt"
          busy={isLoading}
          onConfirm={() => void confirm()}
          onCancel={() => {
            reset();
            setPicked(null);
          }}
        >
          <p>
            Trụ <b>{picked.serial_number}</b>
            {picked.model && <> ({picked.model})</>}
            {picked.site && (
              <>
                {' '}
                tại trạm <b>{picked.site.site_name}</b>
              </>
            )}
            . Hệ thống tạo súng theo model và cấp mật khẩu kết nối. Mật khẩu chỉ hiện một lần.
          </p>
          {error && <FieldError message={activateError(error)} />}
        </ConfirmDialog>
      )}
      {result && (
        <Modal
          opened
          onClose={done}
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
                  <Button
                    component={Link}
                    variant="default"
                    to={`/operator/charge-points/${result.charge_point_id}`}
                    onClick={() => reset()}
                  >
                    Xem trụ sạc
                  </Button>
                  <Button type="button" onClick={done}>
                    Đã lưu, về danh sách
                  </Button>
                </>
              }
            />
          </Stack>
        </Modal>
      )}
    </>
  );
}
