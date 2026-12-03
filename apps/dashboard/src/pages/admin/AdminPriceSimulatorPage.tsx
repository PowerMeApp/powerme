/**
 * "Giả lập giá" (Admin, T234): chọn một phiên đã quyết toán hoặc nhập một đơn hàng giả định, chọn tối
 * đa 8 bảng giá (bảng giá mẫu VN / CN / US / EU và bảng giá thật của trạm) rồi so tiền. CSMS tính mọi
 * số theo đúng đường quyết toán; màn này chỉ hiển thị. Xuất PDF bằng hộp in của trình duyệt (CSS
 * `@media print` ẩn menu và form), xuất CSV các dòng phân rã.
 */
import {
  Button,
  Checkbox,
  Group,
  Loader,
  NumberInput,
  Select,
  SimpleGrid,
  Table,
  Tabs,
  TextInput,
  VisuallyHidden,
} from '@mantine/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type {
  AdminSessionItem,
  SimulatePricingRequest,
  SimulatePricingResponse,
  SimulateTariffRef,
} from '@powerme/shared';
import {
  useGetPricingTemplatesQuery,
  useListAdminSessionsQuery,
  SITE_PICKER_SIZE,
  useListAdminSitesQuery,
  useSimulatePricingMutation,
} from '../../core/api/api';
import { saveFile } from '../../core/download/saveFile';
import { useDebounced } from '../../core/search/search';
import { vnd, when } from '../../features/billing/format';
import {
  kwh,
  MAX_TARIFFS,
  simulationCsv,
  simulatorError,
  vnInputToIso,
} from '../../features/price-simulator/model';
import { SimulationResults } from '../../features/price-simulator/SimulationResults';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { SearchInput } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { StatCard } from '../../ui/StatCard';

type SourceTab = 'session' | 'profile';

function SessionPicker({
  selected,
  onSelect,
}: {
  selected: AdminSessionItem | null;
  onSelect: (s: AdminSessionItem) => void;
}) {
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const { data, isLoading, error } = useListAdminSessionsQuery({ q });
  // Phiên đã quyết toán = đã có khoản trừ `session_debit` (cùng transaction với bảng kê).
  const settled = (data?.items ?? []).filter((s) => s.debit_vnd !== null);
  return (
    <>
      <SearchInput
        label="Tìm phiên"
        value={search}
        placeholder="Mã phiên hoặc email tài xế"
        maxLength={254}
        onChange={setSearch}
      />
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{simulatorError(error)}</Notice>
      ) : settled.length === 0 ? (
        <EmptyState>Không có phiên đã quyết toán nào khớp.</EmptyState>
      ) : (
        <DataTable minWidth={760}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Mã phiên</Table.Th>
              <Table.Th scope="col">Trạm</Table.Th>
              <Table.Th scope="col">Bắt đầu</Table.Th>
              <Table.Th scope="col">Điện năng</Table.Th>
              <Table.Th scope="col">Đã trừ</Table.Th>
              <Table.Th scope="col">
                <VisuallyHidden>Chọn</VisuallyHidden>
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {settled.map((s) => (
              <Table.Tr
                key={s.id}
                aria-label={`Phiên ${s.id}`}
                aria-selected={selected?.id === s.id}
              >
                <Table.Td className="cell-title nowrap">#{s.id}</Table.Td>
                <Table.Td>{s.site_name ?? '—'}</Table.Td>
                <Table.Td className="nowrap">{when(s.started_at)}</Table.Td>
                <Table.Td className="nowrap">
                  {s.energy_wh === null ? '—' : kwh(s.energy_wh)}
                </Table.Td>
                <Table.Td className="nowrap">{vnd(s.debit_vnd ?? 0)}</Table.Td>
                <Table.Td>
                  <Button
                    size="compact-sm"
                    variant={selected?.id === s.id ? 'filled' : 'default'}
                    onClick={() => onSelect(s)}
                  >
                    {selected?.id === s.id ? 'Đã chọn' : 'Chọn'}
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}

export function AdminPriceSimulatorPage() {
  const [tab, setTab] = useState<SourceTab>('session');
  const [session, setSession] = useState<AdminSessionItem | null>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [energyKwh, setEnergyKwh] = useState<number | string>('');
  const [templates, setTemplates] = useState<string[]>([]);
  const [useSite, setUseSite] = useState(true);
  const [profileSite, setProfileSite] = useState<string | null>(null);
  const [result, setResult] = useState<SimulatePricingResponse | null>(null);
  const [exportedAt, setExportedAt] = useState(() => new Date());

  const catalog = useGetPricingTemplatesQuery();
  const sites = useListAdminSitesQuery({ page_size: SITE_PICKER_SIZE });
  const [simulate, run] = useSimulatePricingMutation();
  const [failure, setFailure] = useState<typeof run.error>(undefined);

  // Đổi nguồn (phiên / tham số) hoặc bảng giá thì kết quả / lỗi cũ không còn đúng với lựa chọn: xoá
  // đi, và tăng phiên bản đầu vào để response của request đang chạy (lựa chọn cũ) bị bỏ qua.
  const inputVersion = useRef(0);
  useEffect(() => {
    inputVersion.current += 1;
    setResult(null);
    setFailure(undefined);
  }, [tab, session, start, end, energyKwh, templates, useSite, profileSite]);

  // Bảng giá thật của trạm: trạm của phiên (mặc định bật), hoặc trạm chọn cho đơn hàng giả định.
  const siteId = tab === 'session' ? (useSite ? (session?.site_id ?? null) : null) : profileSite;
  const count = templates.length + (siteId ? 1 : 0);

  const request = useMemo((): SimulatePricingRequest | null => {
    const tariffs: SimulateTariffRef[] = [...templates];
    if (siteId) tariffs.push({ site: Number(siteId) });
    if (tariffs.length === 0 || tariffs.length > MAX_TARIFFS) return null;
    if (tab === 'session')
      return session ? { source: { session_id: Number(session.id) }, tariffs } : null;
    const kwhValue = typeof energyKwh === 'number' ? energyKwh : Number.NaN;
    if (!start || !end || !(kwhValue > 0)) return null;
    // Chỉ đổi đơn vị kWh → Wh; mọi phép tính giá ở CSMS.
    return {
      source: {
        profile: {
          start: vnInputToIso(start),
          end: vnInputToIso(end),
          energy_wh: Math.round(kwhValue * 1000),
        },
      },
      tariffs,
    };
  }, [tab, session, start, end, energyKwh, templates, siteId]);

  const submit = async () => {
    if (!request) return;
    const v = inputVersion.current;
    setFailure(undefined);
    const r = await simulate(request);
    // Response trễ của lựa chọn cũ: không hiện kết quả, không bật xuất PDF / CSV, không hiện lỗi.
    if (inputVersion.current !== v) return;
    if ('data' in r && r.data) setResult(r.data);
    else if ('error' in r) setFailure(r.error);
  };
  // In PDF: biểu đồ vẽ lại với chiều rộng cố định (vừa A4 dọc) trước khi trình duyệt chụp trang in,
  // kể cả khi người dùng tự bấm Ctrl+P (beforeprint / afterprint).
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => {
      flushSync(() => {
        setPrinting(true);
        setExportedAt(new Date());
      });
    };
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  const printPdf = () => {
    setExportedAt(new Date());
    setPrinting(true);
    // Hai khung hình: một để React vẽ khung 680px, một để biểu đồ đo lại và vẽ cột.
    requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
  };
  const saveCsv = () => {
    if (!result) return;
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    saveFile(simulationCsv(result), `gia-lap-gia_${stamp}.csv`, 'text/csv;charset=utf-8');
  };

  return (
    <div className="price-simulator">
      {/* Khổ in chỉ áp khi màn này đang mở: thẻ style mất khi rời màn. */}
      <style>{'@media print { @page { size: A4 portrait; margin: 12mm 10mm; } }'}</style>
      <div className="print-only print-title">
        <h1>PowerMe — Giả lập giá</h1>
        <p>
          Xuất lúc {exportedAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} (giờ Việt
          Nam)
        </p>
      </div>
      <PageHeader
        crumbs={[{ label: 'Giả lập giá' }]}
        title="Giả lập giá"
        subtitle="So một phiên dưới bảng giá của trạm và các bảng giá mẫu VN / Trung Quốc / Mỹ / châu Âu"
        actions={
          <Group gap="sm" className="no-print">
            <Button variant="default" disabled={!result} onClick={saveCsv}>
              Xuất CSV
            </Button>
            <Button disabled={!result} onClick={printPdf}>
              Xuất PDF
            </Button>
          </Group>
        }
      />
      <div className="no-print">
        <StatCard label="Đơn hàng mẫu">
          <Tabs
            value={tab}
            onChange={(v) => setTab((v as SourceTab) ?? 'session')}
            keepMounted={false}
          >
            <Tabs.List>
              <Tabs.Tab value="session">Phiên đã dừng</Tabs.Tab>
              <Tabs.Tab value="profile">Nhập tham số</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="session" pt="sm">
              <SessionPicker selected={session} onSelect={setSession} />
            </Tabs.Panel>
            <Tabs.Panel value="profile" pt="sm">
              <SimpleGrid cols={{ base: 1, sm: 3 }}>
                <TextInput
                  type="datetime-local"
                  label="Bắt đầu (giờ Việt Nam)"
                  value={start}
                  onChange={(e) => setStart(e.currentTarget.value)}
                />
                <TextInput
                  type="datetime-local"
                  label="Kết thúc (giờ Việt Nam)"
                  value={end}
                  onChange={(e) => setEnd(e.currentTarget.value)}
                />
                <NumberInput
                  label="Điện năng (kWh)"
                  min={0.001}
                  decimalScale={3}
                  value={energyKwh}
                  onChange={setEnergyKwh}
                />
              </SimpleGrid>
              <p className="muted small">Giả định công suất đều trong suốt khoảng thời gian.</p>
            </Tabs.Panel>
          </Tabs>
        </StatCard>
        <StatCard label="Bảng giá" title={`Bảng giá (${count}/${MAX_TARIFFS})`}>
          {catalog.error ? (
            <Notice tone="error">{simulatorError(catalog.error)}</Notice>
          ) : !catalog.data ? (
            <Loader size="sm" aria-label="Đang tải…" />
          ) : (
            <>
              <Checkbox.Group
                value={templates}
                onChange={setTemplates}
                label="Bảng giá mẫu (tham khảo)"
              >
                <SimpleGrid cols={{ base: 1, sm: 2 }} mt="xs">
                  {catalog.data.templates.map((t) => (
                    <Checkbox
                      key={t.id}
                      value={t.id}
                      label={t.name}
                      description={
                        t.per_minute_vnd
                          ? `${t.region} · có phí ${vnd(t.per_minute_vnd)}/phút`
                          : t.region
                      }
                      disabled={!templates.includes(t.id) && count >= MAX_TARIFFS}
                    />
                  ))}
                </SimpleGrid>
              </Checkbox.Group>
              <p className="muted small">
                Khung giờ của mọi bảng giá mẫu tính theo giờ Việt Nam. Giá quy đổi theo tỷ giá cố
                định ngày {catalog.data.fx.as_of} ({catalog.data.fx.note.toLowerCase()}).
              </p>
            </>
          )}
          {tab === 'session' ? (
            <Checkbox
              mt="sm"
              checked={useSite}
              onChange={(e) => setUseSite(e.currentTarget.checked)}
              disabled={!useSite && count >= MAX_TARIFFS}
              label={`Bảng giá thật của trạm${session?.site_name ? ` (${session.site_name})` : ' của phiên'}`}
            />
          ) : (
            <Select
              mt="sm"
              clearable
              searchable
              label="Bảng giá thật của trạm (tuỳ chọn)"
              placeholder="Không so với trạm nào"
              value={profileSite}
              onChange={setProfileSite}
              disabled={!profileSite && count >= MAX_TARIFFS}
              data={(sites.data?.items ?? []).map((s) => ({
                value: s.site_id,
                label: `${s.site_name} · ${s.operator_name}`,
              }))}
            />
          )}
          <Group mt="md">
            <Button onClick={submit} disabled={!request} loading={run.isLoading}>
              Giả lập
            </Button>
          </Group>
        </StatCard>
      </div>
      {failure && !run.isLoading && <Notice tone="error">{simulatorError(failure)}</Notice>}
      {result ? (
        <SimulationResults result={result} printing={printing} />
      ) : (
        <EmptyState>Chọn đơn hàng và bảng giá rồi bấm "Giả lập".</EmptyState>
      )}
    </div>
  );
}
