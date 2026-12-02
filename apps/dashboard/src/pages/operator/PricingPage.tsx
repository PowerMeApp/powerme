/** Screen 24: site tariffs (with Operator default fallback) and read-only promotions (T209). */
import { Button, Card, Group, Loader, SimpleGrid, Table, Text, Title } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import type { TariffSchedule } from '@powerme/shared';
import {
  useOperatorPromotionsQuery,
  useOperatorTariffsQuery,
  useOperatorMeQuery,
} from '../../core/api/api';
import { BAND, pricingError, promotionStatus, vnd } from '../../features/pricing/format';
import { TariffEditor } from '../../features/pricing/TariffEditor';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, useClientPage } from '../../ui/Pager';
import { QueueSwitch } from '../../ui/QueueSwitch';
import { StatusBadge } from '../../ui/StatusBadge';
import { DataTable, EmptyState } from '../../ui/DataTable';
const day = (ymd: string) => ymd.split('-').reverse().join('/');
const when = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

function ScheduleTable({ schedule, label }: { schedule: TariffSchedule; label: string }) {
  return (
    <Card component="section" padding={0} className="table-card" aria-label={label}>
      <Title order={2} className="section-title table-toolbar">
        {label} · từ {day(schedule.effective_from)}
        {schedule.effective_to ? ` đến ${day(schedule.effective_to)}` : ''}
      </Title>
      <Table.ScrollContainer minWidth={420} type="native">
        <Table className="data-table">
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Khung giờ</Table.Th>
              <Table.Th scope="col">Loại</Table.Th>
              <Table.Th scope="col">Giá</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {schedule.periods.map((p) => (
              <Table.Tr key={`${p.time_start}-${p.band}`} aria-label={`${label} ${p.time_start}`}>
                <Table.Td className="nowrap">
                  {p.time_start} – {p.time_end}
                </Table.Td>
                <Table.Td>
                  <StatusBadge tone={BAND[p.band][1]}>{BAND[p.band][0]}</StatusBadge>
                </Table.Td>
                <Table.Td className="nowrap">{vnd(p.price_per_kwh_vnd)}/kWh</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Card>
  );
}

function TariffTab({ onNote }: { onNote: (n: Note) => void }) {
  const { data: me } = useOperatorMeQuery();
  const siteId = me?.site_id ?? undefined;
  const siteName = me?.site_name ?? me?.site_code ?? siteId;
  const {
    currentData: data,
    error,
    isFetching,
  } = useOperatorTariffsQuery(siteId, { skip: !siteId });
  const [editing, setEditing] = useState(false);
  return (
    <>
      <Group justify="space-between" align="end">
        <Text size="sm">Trạm sạc · {siteName}</Text>
        <Button
          type="button"
          leftSection={<IconPlus size={16} aria-hidden="true" />}
          disabled={!siteId || !data}
          onClick={() => {
            onNote(null);
            setEditing(true);
          }}
        >
          Lập biểu giá mới
        </Button>
      </Group>
      {isFetching && !data ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{pricingError(error)}</Notice>
      ) : !data?.current && !data?.upcoming.length ? (
        <Notice tone="warn" role="note">
          Trạm chưa có biểu giá. Tài xế chưa bắt đầu sạc được cho tới khi có biểu giá.
        </Notice>
      ) : (
        <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
          {data.current && (
            <ScheduleTable
              schedule={data.current}
              label={data.source === 'operator' ? 'Đang dùng biểu giá chung' : 'Đang áp dụng'}
            />
          )}
          {data.upcoming.map((s) => (
            <ScheduleTable key={s.effective_from} schedule={s} label="Sắp áp dụng" />
          ))}
        </SimpleGrid>
      )}
      {editing && siteId && data && (
        <TariffEditor
          siteId={siteId}
          current={data.upcoming.at(-1) ?? data.current}
          onCancel={() => setEditing(false)}
          onDone={(text) => {
            setEditing(false);
            onNote({ tone: 'ok', text });
          }}
        />
      )}
    </>
  );
}

function PromotionTab() {
  const { data, error, isLoading } = useOperatorPromotionsQuery();
  const { pageRows, paged, pagerProps } = useClientPage(data?.items ?? []);

  return (
    <>
      <Text size="sm" c="dimmed">
        Quản trị viên quản lý khuyến mãi của đơn vị. Mã khuyến mãi chưa được áp dụng khi tính tiền
        phiên sạc.
      </Text>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{pricingError(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>Chưa có khuyến mãi nào.</EmptyState>
      ) : (
        <DataTable
          minWidth={720}
          footer={paged ? <Pager label="Phân trang khuyến mãi" {...pagerProps} /> : undefined}
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Mã</Table.Th>
              <Table.Th scope="col">Giảm</Table.Th>
              <Table.Th scope="col">Thời gian</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {pageRows.map((p) => {
              const [label, tone] = promotionStatus(p);
              return (
                <Table.Tr key={p.id} aria-label={`Khuyến mãi ${p.promotion_code}`}>
                  <Table.Td className="cell-title">{p.promotion_code}</Table.Td>
                  <Table.Td className="nowrap">
                    {p.discount_type === 'percent' ? `${p.discount_value}%` : vnd(p.discount_value)}
                  </Table.Td>
                  <Table.Td className="small">
                    {when(p.valid_from)} – {when(p.valid_to)}
                  </Table.Td>
                  <Table.Td>
                    <StatusBadge tone={tone}>{label}</StatusBadge>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}

export function PricingPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'promotions' ? 'promotions' : 'tariffs';
  const [note, setNote] = useState<Note>(null);
  const switchTab = (next: 'tariffs' | 'promotions') => {
    setNote(null);
    setParams(
      (p) => {
        if (next === 'promotions') p.set('tab', 'promotions');
        else p.delete('tab');
        return p;
      },
      { replace: true },
    );
  };
  return (
    <>
      <PageHeader crumbs={[{ label: 'Giá & khuyến mãi' }]} title="Giá & khuyến mãi" />
      <QueueSwitch
        label="Mục"
        value={tab}
        onChange={switchTab}
        items={[
          { key: 'tariffs', label: 'Biểu giá' },
          { key: 'promotions', label: 'Khuyến mãi' },
        ]}
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {tab === 'tariffs' ? <TariffTab onNote={setNote} /> : <PromotionTab />}
    </>
  );
}
