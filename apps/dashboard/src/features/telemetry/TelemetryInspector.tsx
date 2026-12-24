/**
 * T252 — Session Telemetry Inspector (UI-51, UC-OPS-14, FR-26, BR-P75/P76), two tabs of the
 * session page for the Operator (its station) and the Admin:
 * - "Đo đạc": the whole session from `telemetry-series`, then, while the session runs, the live
 *   samples of the T249 socket. One chart per group of lines with the same unit (power with the
 *   power the charger allows, energy, SoC, current, voltage, temperature); the reason power went
 *   down (BR-P76); the samples of the chart in a table. A point or a row opens its OCPP frame
 *   (FR-26: every value traceable to the frame it came from).
 * - "Bản tin OCPP": every frame of the session with its reply, filtered by action, paged on the
 *   server; a row opens the same frame panel.
 */
import { LineChart } from '@mantine/charts';
import {
  Badge,
  Button,
  Code,
  CopyButton,
  Drawer,
  Group,
  Loader,
  SegmentedControl,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { useCallback, useMemo, useState } from 'react';
import type {
  LiveTelemetrySample,
  SessionOcppFrame,
  SessionTelemetrySeries,
} from '@powerme/shared';
import {
  errorMessage,
  FRAME_PAGE_SIZE,
  useSessionOcppFrameQuery,
  useSessionOcppFramesQuery,
  useSessionTelemetrySeriesQuery,
  type ApiError,
  type SessionScope,
} from '../../core/api/api';
import { when } from '../../core/format/time';
import { InfoList } from '../payments/detail';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SelectFilter } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { Section } from '../../ui/PageHeader';
import { Pager, pageCount, useClientPage } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import { RUNNING } from '../sessions/format';
import {
  available,
  chartRows,
  DIRECTION,
  GROUPS,
  key,
  MEASURAND_LABEL,
  mergeLive,
  MESSAGE_TYPE,
  REASON_LABEL,
} from './model';
import { useLiveTelemetry, type LiveStatus } from './useLiveTelemetry';

const COLORS = ['blue.6', 'orange.6'];
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
const num = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });

const LIVE: Record<Exclude<LiveStatus, 'off'>, [string, string]> = {
  connecting: ['Đang kết nối…', 'muted'],
  live: ['Trực tiếp', 'ok'],
  reconnecting: ['Mất kết nối, đang nối lại…', 'major'],
  denied: ['Không nhận được dữ liệu trực tiếp', 'critical'],
};

/** Frame panel: shared by both tabs. `frameId` null = closed. */
function FramePanel({
  scope,
  sessionId,
  frameId,
  onClose,
  onOpen,
}: {
  scope: SessionScope;
  sessionId: string;
  frameId: string | null;
  onClose: () => void;
  onOpen: (frameId: string) => void;
}) {
  const { currentData, error, isFetching } = useSessionOcppFrameQuery(
    { scope, id: sessionId, frameId: frameId ?? '' },
    { skip: frameId === null },
  );
  return (
    <Drawer
      opened={frameId !== null}
      onClose={onClose}
      position="right"
      size={620}
      title={currentData ? frameTitle(currentData.frame) : 'Bản tin OCPP'}
      classNames={{ title: 'sheet-title' }}
    >
      {isFetching && !currentData ? (
        <Loader size="sm" aria-label="Đang tải bản tin…" />
      ) : error ? (
        <Notice tone={(error as ApiError).status === 404 ? 'warn' : 'error'}>
          {(error as ApiError).status === 404
            ? 'Không tìm thấy bản tin này trong phiên.'
            : errorMessage(error)}
        </Notice>
      ) : currentData ? (
        <Stack gap="md">
          <FrameView f={currentData.frame} />
          <Text size="xs" c="dimmed">
            Mã thẻ (idTag) được che, chỉ còn 4 ký tự cuối.
          </Text>
          {currentData.pair ? (
            <Section
              label={
                currentData.pair.message_type === 2 ? 'Yêu cầu tương ứng' : 'Trả lời tương ứng'
              }
              actions={
                <Button
                  size="compact-sm"
                  variant="subtle"
                  onClick={() => onOpen(currentData.pair!.id)}
                >
                  Mở bản tin này
                </Button>
              }
            >
              <FrameView f={currentData.pair} label="Nội dung bản tin tương ứng" />
            </Section>
          ) : (
            currentData.frame.message_type === 2 && (
              <Text size="sm" c="dimmed">
                Chưa có bản tin trả lời cho yêu cầu này.
              </Text>
            )
          )}
        </Stack>
      ) : null}
    </Drawer>
  );
}

const frameTitle = (f: SessionOcppFrame) =>
  `${f.action ?? 'Bản tin'} · ${f.message_type ? MESSAGE_TYPE[f.message_type] : 'Không đọc được'}`;

function FrameView({
  f,
  label = 'Nội dung bản tin OCPP',
}: {
  f: SessionOcppFrame & { raw: unknown };
  label?: string;
}) {
  const json = JSON.stringify(f.raw, null, 2);
  return (
    <Stack gap="xs">
      <InfoList
        rows={[
          ['Chiều', DIRECTION[f.direction]],
          ['Loại', f.message_type ? MESSAGE_TYPE[f.message_type] : 'Không đọc được'],
          ['Mã bản tin', f.unique_id],
          ['CSMS nhận lúc', when(f.received_at)],
          ['Giờ của trụ', f.cp_timestamp ? when(f.cp_timestamp) : '—'],
          ['Kiểm tra', <FrameFlags key="flags" f={f} />],
        ]}
      />
      <Group justify="space-between">
        <Text size="sm" fw={600}>
          Nội dung gốc
        </Text>
        <CopyButton value={json}>
          {({ copied, copy }) => (
            <Button size="compact-sm" variant="subtle" onClick={copy}>
              {copied ? 'Đã chép' : 'Chép JSON'}
            </Button>
          )}
        </CopyButton>
      </Group>
      <Code block aria-label={label} style={{ maxHeight: 420, overflow: 'auto' }}>
        {json}
      </Code>
    </Stack>
  );
}

function FrameFlags({ f }: { f: SessionOcppFrame }) {
  if (!f.replayed && !f.validation_error) return <StatusBadge tone="ok">Hợp lệ</StatusBadge>;
  return (
    <Group gap={6}>
      {f.replayed && <StatusBadge tone="major">Gửi lại sau khi nối lại</StatusBadge>}
      {f.validation_error && (
        <StatusBadge tone="critical" title={f.validation_error}>
          Sai định dạng
        </StatusBadge>
      )}
    </Group>
  );
}

// ---------------------------------------------------------------------------------------------

export function TelemetryTab({
  sessionId,
  status,
  scope,
}: {
  sessionId: string;
  status: string;
  scope: SessionScope;
}) {
  const running = RUNNING.has(status);
  const { data, error, isLoading } = useSessionTelemetrySeriesQuery({ scope, id: sessionId });
  const [live, setLive] = useState<LiveTelemetrySample[]>([]);
  const onSamples = useCallback(
    (s: LiveTelemetrySample[]) => setLive((prev) => [...prev, ...s]),
    [],
  );
  const liveStatus = useLiveTelemetry({
    scope,
    id: sessionId,
    after: data?.cursor ?? null,
    enabled: running && !!data,
    onSamples,
  });
  const series = useMemo(() => (data ? mergeLive(data, live) : null), [data, live]);
  const [picked, setPicked] = useState<string | null>(null);
  const [frame, setFrame] = useState<string | null>(null);

  if (isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error && !data)
    return (error as ApiError).status === 404 ? (
      <EmptyState>Máy chủ chưa hỗ trợ xem đo đạc. Hãy cập nhật và khởi động lại CSMS.</EmptyState>
    ) : (
      <Notice tone="error">{errorMessage(error)}</Notice>
    );
  if (!series) return null;
  const { groups, missing } = available(series);
  const group = groups.find((g) => g.value === picked) ?? groups[0];

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center">
        {running && liveStatus !== 'off' ? (
          <StatusBadge tone={LIVE[liveStatus][1]}>{LIVE[liveStatus][0]}</StatusBadge>
        ) : (
          <Text size="sm" c="dimmed">
            {running ? 'Đang tải lịch sử…' : 'Phiên đã kết thúc: số đo của cả phiên.'}
          </Text>
        )}
        <ReasonNow series={series} running={running} />
      </Group>
      {liveStatus === 'denied' && (
        <Notice tone="warn">
          Không mở được kết nối trực tiếp (hết phiên đăng nhập hoặc mất quyền với trạm). Tải lại
          trang để thử lại; số đo đã lưu vẫn hiện bên dưới.
        </Notice>
      )}
      {series.replayed_total > 0 && (
        <Notice tone="warn">
          {series.replayed_total} số đo được trụ gửi lại sau khi nối lại (gửi bù).
        </Notice>
      )}
      {!group ? (
        <EmptyState>
          {running
            ? 'Chưa có số đo. Trụ gửi số đo khoảng 10 giây một lần trong lúc sạc.'
            : 'Phiên này không có số đo nào.'}
        </EmptyState>
      ) : (
        <>
          {groups.length > 1 && (
            <SegmentedControl
              aria-label="Chọn biểu đồ"
              value={group.value}
              onChange={setPicked}
              data={groups.map((g) => ({ value: g.value, label: g.label }))}
            />
          )}
          <GroupChart series={series} groupValue={group.value} onFrame={setFrame} />
          {missing.length > 0 && (
            <Text size="sm" c="dimmed">
              Trụ không gửi: {missing.map((m) => MEASURAND_LABEL[m]).join(', ')}.
            </Text>
          )}
          <SampleTable series={series} groupValue={group.value} onFrame={setFrame} />
          <ReasonHistory series={series} onFrame={setFrame} />
        </>
      )}
      <FramePanel
        scope={scope}
        sessionId={sessionId}
        frameId={frame}
        onClose={() => setFrame(null)}
        onOpen={setFrame}
      />
    </Stack>
  );
}

function ReasonNow({ series, running }: { series: SessionTelemetrySeries; running: boolean }) {
  // Only while charging: after the session ends (gun out), the last reason is history, shown in
  // "Thay đổi công suất", not a current state.
  if (!running) return null;
  const r = series.current_reason;
  return r ? (
    <Badge color="warning" variant="light" size="lg" aria-label="Lý do giảm công suất">
      {REASON_LABEL[r]}
    </Badge>
  ) : (
    <Text size="sm" c="dimmed">
      Công suất không bị giới hạn
    </Text>
  );
}

function GroupChart({
  series,
  groupValue,
  onFrame,
}: {
  series: SessionTelemetrySeries;
  groupValue: string;
  onFrame: (frameId: string) => void;
}) {
  const group = GROUPS.find((g) => g.value === groupValue)!;
  const rows: Record<string, number | string | null>[] = chartRows(series, group).map((r) => ({
    ...r,
    time: clock(String(r['at'])),
  }));
  const lines = series.lines.filter((l) => group.measurands.includes(l.measurand));
  const thinned = lines.some((l) => l.total > l.points.length);
  return (
    <Section label={`Biểu đồ ${group.label.toLowerCase()} (${group.unit})`}>
      {thinned && (
        <Text size="sm" c="dimmed">
          Phiên dài: mỗi đường vẽ tối đa {series.max_points} điểm cách đều.
        </Text>
      )}
      <LineChart
        h={280}
        data={rows}
        dataKey="time"
        series={lines.map((l, i) => ({
          name: key(l.measurand),
          label: `${MEASURAND_LABEL[l.measurand]} (${l.unit})`,
          color: COLORS[i % COLORS.length]!,
        }))}
        curveType="monotone"
        withDots={false}
        withLegend
        connectNulls
        valueFormatter={num}
        xAxisProps={{ minTickGap: 24 }}
        lineChartProps={{
          onClick: (state: { activeTooltipIndex?: number | string | null }) => {
            const i = Number(state?.activeTooltipIndex);
            const id = Number.isInteger(i) ? rows[i]?.['frame_id'] : null;
            if (typeof id === 'string') onFrame(id);
          },
          style: { cursor: 'pointer' },
        }}
      />
      <Text size="xs" c="dimmed">
        Bấm vào biểu đồ để mở bản tin OCPP của điểm đó.
      </Text>
    </Section>
  );
}

function SampleTable({
  series,
  groupValue,
  onFrame,
}: {
  series: SessionTelemetrySeries;
  groupValue: string;
  onFrame: (frameId: string) => void;
}) {
  const group = GROUPS.find((g) => g.value === groupValue)!;
  const lines = series.lines.filter((l) => group.measurands.includes(l.measurand));
  // Newest first, like the other history tables.
  const rows = useMemo(() => chartRows(series, group).reverse(), [series, group]);
  const paging = useClientPage(rows);
  return (
    <Section label="Số đo">
      <DataTable
        label="Số đo của biểu đồ"
        minWidth={560}
        footer={paging.paged && <Pager label="Phân trang số đo" {...paging.pagerProps} />}
      >
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Giờ của trụ</Table.Th>
            {lines.map((l) => (
              <Table.Th key={l.measurand} ta="right">
                {MEASURAND_LABEL[l.measurand]} ({l.unit})
              </Table.Th>
            ))}
            <Table.Th aria-label="Bản tin" />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {paging.pageRows.map((r) => (
            <Table.Tr key={String(r['at'])}>
              <Table.Td className="nowrap">{when(String(r['at']))}</Table.Td>
              {lines.map((l) => {
                const v = r[key(l.measurand)];
                return (
                  <Table.Td key={l.measurand} ta="right">
                    {typeof v === 'number' ? num(v) : '—'}
                  </Table.Td>
                );
              })}
              <Table.Td ta="right">
                {typeof r['frame_id'] === 'string' ? (
                  <Button
                    size="compact-sm"
                    variant="subtle"
                    onClick={() => onFrame(String(r['frame_id']))}
                  >
                    Xem bản tin
                  </Button>
                ) : (
                  <Text size="xs" c="dimmed">
                    Không có bản tin
                  </Text>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </DataTable>
    </Section>
  );
}

function ReasonHistory({
  series,
  onFrame,
}: {
  series: SessionTelemetrySeries;
  onFrame: (frameId: string) => void;
}) {
  if (series.reasons.length === 0) return null;
  return (
    <Section label="Thay đổi công suất">
      <DataTable label="Lý do giảm công suất theo thời gian" minWidth={520}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Từ lúc</Table.Th>
            <Table.Th>Lý do</Table.Th>
            <Table.Th aria-label="Bản tin" />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {series.reasons.map((r) => (
            <Table.Tr key={`${r.at}-${r.reason}`}>
              <Table.Td className="nowrap">{when(r.at)}</Table.Td>
              <Table.Td>{r.reason ? REASON_LABEL[r.reason] : 'Hết giới hạn'}</Table.Td>
              <Table.Td ta="right">
                {r.frame_id && (
                  <Button size="compact-sm" variant="subtle" onClick={() => onFrame(r.frame_id!)}>
                    Xem bản tin
                  </Button>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </DataTable>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------

export function OcppFramesTab({ sessionId, scope }: { sessionId: string; scope: SessionScope }) {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const [frame, setFrame] = useState<string | null>(null);
  const { currentData, data, error, isFetching } = useSessionOcppFramesQuery({
    scope,
    id: sessionId,
    page,
    ...(action ? { action } : {}),
  });
  const shown = currentData ?? data;
  const actions = shown?.actions ?? [];
  if (!shown && isFetching) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error && !shown)
    return (error as ApiError).status === 404 ? (
      <EmptyState>
        Máy chủ chưa hỗ trợ xem bản tin OCPP. Hãy cập nhật và khởi động lại CSMS.
      </EmptyState>
    ) : (
      <Notice tone="error">{errorMessage(error)}</Notice>
    );
  const items = shown?.items ?? [];
  const total = shown?.total ?? 0;
  return (
    <Stack gap="md">
      <FilterBar>
        <SelectFilter
          label="Loại bản tin"
          value={action}
          onChange={(v) => {
            setAction(v);
            setPage(1);
          }}
          options={[['', 'Tất cả'] as const, ...actions.map((a) => [a, a] as const)]}
        />
      </FilterBar>
      {items.length === 0 ? (
        <EmptyState>Chưa có bản tin OCPP nào của phiên này.</EmptyState>
      ) : (
        <DataTable
          label="Bản tin OCPP của phiên"
          minWidth={760}
          footer={
            total > FRAME_PAGE_SIZE && (
              <Pager
                label="Phân trang bản tin"
                first={(page - 1) * FRAME_PAGE_SIZE + 1}
                last={(page - 1) * FRAME_PAGE_SIZE + items.length}
                total={total}
                page={page}
                pages={pageCount(total, FRAME_PAGE_SIZE)}
                onPage={setPage}
              />
            )
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th>CSMS nhận lúc</Table.Th>
              <Table.Th>Chiều</Table.Th>
              <Table.Th>Bản tin</Table.Th>
              <Table.Th>Loại</Table.Th>
              <Table.Th>Mã bản tin</Table.Th>
              <Table.Th>Kiểm tra</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((f) => (
              <Table.Tr
                key={f.id}
                aria-label={`Bản tin ${f.id}`}
                data-tone={f.validation_error ? 'critical' : f.replayed ? 'major' : undefined}
              >
                <Table.Td className="nowrap">{when(f.received_at)}</Table.Td>
                <Table.Td className="nowrap">{DIRECTION[f.direction]}</Table.Td>
                <Table.Td>
                  <Button size="compact-sm" variant="subtle" onClick={() => setFrame(f.id)}>
                    {f.action ?? 'Không rõ'}
                  </Button>
                </Table.Td>
                <Table.Td>
                  {f.message_type ? MESSAGE_TYPE[f.message_type] : 'Không đọc được'}
                </Table.Td>
                <Table.Td>
                  <Code>{f.unique_id}</Code>
                </Table.Td>
                <Table.Td>
                  <FrameFlags f={f} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      <FramePanel
        scope={scope}
        sessionId={sessionId}
        frameId={frame}
        onClose={() => setFrame(null)}
        onOpen={setFrame}
      />
    </Stack>
  );
}
