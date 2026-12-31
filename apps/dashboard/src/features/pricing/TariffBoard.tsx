/**
 * T210c, top of the "Biểu giá" page.
 * - Operator: two cards. "Giá đang áp dụng tại trạm" (its own plan, or "đang dùng giá chung") and
 *   "Giá chung của công ty" (the default the Admin set, with its bands). A site with its own price
 *   can go back to the default from a date ("Dùng giá chung cho trạm").
 * - Admin: one line, which company default is in use and which one is queued.
 * "Xuất PDF giá hiện tại" prints the price in force (with its bands) and the queued ones.
 * The team rule (04/12/2026): the Admin sets the general electricity price; an Operator sets its own
 * site's price (regional prices differ); a site without its own price uses the Admin's.
 */
import { Button, Card, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { IconFileTypePdf } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { TariffBoard as Board, TariffPlan } from '@powerme/shared';
import { useTariffBoardQuery } from '../../core/api/api';
import { Notice, type Note } from '../../ui/Notice';
import { usePrintPdf } from '../../ui/print';
import { StatusBadge } from '../../ui/StatusBadge';
import {
  dayLabel,
  effectiveText,
  localDate,
  PLAN_STATE,
  planCode,
  priceRange,
  pricingError,
} from './format';
import { UseDefaultDialog } from './PlanDialogs';
import { ScheduleTable } from './ScheduleTable';
import { TariffPrintSheet, type PrintItem } from './TariffPrintSheet';
import type { PricingScope } from './usePricingScope';

function PdfButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      size="compact-sm"
      variant="default"
      leftSection={<IconFileTypePdf size={16} aria-hidden="true" />}
      disabled={disabled}
      onClick={onClick}
    >
      Xuất PDF giá hiện tại
    </Button>
  );
}

/** What "Xuất PDF giá hiện tại" prints: the price in force with its bands, then the queued ones. */
function printItems(board: Board, siteLabel: string | null): PrintItem[] {
  const own = board.site?.current;
  const current = own ?? board.default.current;
  const items: PrintItem[] = [];
  if (current)
    items.push({
      heading: siteLabel
        ? `Giá đang áp dụng tại ${siteLabel} (${own ? 'giá riêng của trạm' : 'giá chung công ty'})`
        : 'Giá chung đang áp dụng',
      plan: current,
    });
  for (const p of board.site?.upcoming ?? [])
    items.push({ heading: 'Giá riêng của trạm sắp áp dụng', plan: p });
  if (!own)
    for (const p of board.default.upcoming)
      items.push({ heading: 'Giá chung sắp áp dụng', plan: p });
  return items;
}

function PlanLine({ plan, base }: { plan: TariffPlan; base: string }) {
  const [label, tone] = PLAN_STATE[plan.state];
  return (
    <Group gap="xs" wrap="wrap">
      <Link to={`${base}/tariffs/${plan.id}`} className="cell-title">
        {planCode(plan)}
      </Link>
      <StatusBadge tone={tone}>{label}</StatusBadge>
      <Text size="sm" c="dimmed">
        {effectiveText(plan)} · {priceRange(plan)}
      </Text>
    </Group>
  );
}

function Upcoming({ plans, base }: { plans: TariffPlan[]; base: string }) {
  if (!plans.length) return null;
  return (
    <Text size="sm">
      Sắp áp dụng:{' '}
      {plans.map((p, i) => (
        <span key={p.id}>
          {i > 0 && ', '}
          <Link to={`${base}/tariffs/${p.id}`} className="cell-title">
            {planCode(p)}
          </Link>
          {` từ ${dayLabel(p.effective_from)}`}
        </span>
      ))}
    </Text>
  );
}

export function TariffBoard({ scope, onNote }: { scope: PricingScope; onNote: (n: Note) => void }) {
  const { data, error } = useTariffBoardQuery({
    ...(scope.operatorId ? { operatorId: scope.operatorId } : {}),
    ...(scope.ownSite ? { siteId: scope.ownSite.id } : {}),
  });
  const [confirm, setConfirm] = useState(false);
  const pdf = usePrintPdf();
  if (error && !data) return <Notice tone="error">{pricingError(error)}</Notice>;
  if (!data) return null;
  const siteLabel = scope.ownSite?.label ?? null;
  const items = printItems(data, siteLabel);
  const sheet = pdf.job && (
    <TariffPrintSheet
      job={pdf.job}
      title={siteLabel ? `Giá hiện tại · ${siteLabel}` : 'Giá chung hiện tại'}
      items={items}
    />
  );
  const exportPdf = () =>
    pdf.print(
      `bang-gia-hien-tai_${scope.ownSite ? scope.ownSite.label.split(' · ')[0] : 'gia-chung'}_${localDate(0)}`,
    );
  if (scope.role === 'admin')
    return (
      <>
        <AdminSummary
          board={data}
          base={scope.base}
          pdf={<PdfButton disabled={!items.length} onClick={exportPdf} />}
        />
        {sheet}
      </>
    );
  const site = data.site;
  const ownSite = scope.ownSite!;
  return (
    <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
      {sheet}
      <Card component="section" className="tile" aria-label="Giá đang áp dụng tại trạm">
        <Stack gap="xs">
          <Group justify="space-between" gap="xs">
            <Title order={2} className="tile-title">
              Giá đang áp dụng tại trạm
            </Title>
            <PdfButton disabled={!items.length} onClick={exportPdf} />
          </Group>
          <Text size="sm" c="dimmed">
            {ownSite.label}
          </Text>
          {site?.current ? (
            <>
              <Text size="sm">Trạm đang dùng giá riêng:</Text>
              <PlanLine plan={site.current} base={scope.base} />
            </>
          ) : data.default.current ? (
            <Text size="sm">
              Trạm chưa có giá riêng nên <b>đang dùng giá chung</b>{' '}
              <Link to={`${scope.base}/tariffs/${data.default.current.id}`} className="cell-title">
                {planCode(data.default.current)}
              </Link>
              .
            </Text>
          ) : (
            <Notice tone="warn" role="note">
              Trạm chưa có giá riêng và công ty chưa có giá chung: tài xế chưa sạc được.
            </Notice>
          )}
          <Upcoming plans={site?.upcoming ?? []} base={scope.base} />
          {(!!site?.current || !!site?.upcoming.length) && (
            <Group>
              <Button
                type="button"
                size="compact-sm"
                variant="light"
                disabled={!data.default.current && !data.default.upcoming.length}
                onClick={() => {
                  onNote(null);
                  setConfirm(true);
                }}
              >
                Dùng giá chung cho trạm
              </Button>
            </Group>
          )}
        </Stack>
      </Card>
      <Card component="section" className="tile" aria-label="Giá chung của công ty">
        <Stack gap="xs">
          <Title order={2} className="tile-title">
            Giá chung của công ty
          </Title>
          <Text size="sm" c="dimmed">
            Quản trị viên đặt theo giá điện chung; trạm không có giá riêng dùng giá này.
          </Text>
          {data.default.current ? (
            <>
              <PlanLine plan={data.default.current} base={scope.base} />
              <ScheduleTable
                periods={data.default.current.periods}
                label="Khung giờ giá chung"
                highlightNow={data.source === 'operator'}
              />
            </>
          ) : (
            <Text size="sm">Công ty chưa có giá chung đang áp dụng.</Text>
          )}
          <Upcoming plans={data.default.upcoming} base={scope.base} />
        </Stack>
      </Card>
      {confirm && (
        <UseDefaultDialog
          scope={scope}
          siteId={ownSite.id}
          siteLabel={ownSite.label}
          onCancel={() => setConfirm(false)}
          onDone={(text) => {
            setConfirm(false);
            onNote({ tone: 'ok', text });
          }}
        />
      )}
    </SimpleGrid>
  );
}

function AdminSummary({ board, base, pdf }: { board: Board; base: string; pdf: ReactNode }) {
  const { current, upcoming } = board.default;
  return (
    <Card component="section" className="tile" aria-label="Giá chung đang dùng">
      <Stack gap={4}>
        {current ? (
          <Group gap="xs" justify="space-between">
            <Group gap="xs">
              <Text size="sm" fw={600}>
                Giá chung đang dùng:
              </Text>
              <PlanLine plan={current} base={base} />
            </Group>
            {pdf}
          </Group>
        ) : (
          <Notice tone="warn" role="note">
            Công ty chưa có giá chung đang dùng: trạm không có giá riêng chưa sạc được. Bấm "Tạo
            biểu giá" và chọn phạm vi "Giá chung công ty".
          </Notice>
        )}
        <Upcoming plans={upcoming} base={base} />
      </Stack>
    </Card>
  );
}
