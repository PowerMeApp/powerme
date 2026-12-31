/**
 * T210c one price of the history (/admin/tariffs/:id, /operator/tariffs/:id): general information
 * (scope, state, dates, who created it and when) and its bands. Read-only — prices are never
 * edited, deleted or reused; a replaced one links to the price that replaced it. "Xuất PDF" prints
 * it on one A4 sheet (browser print dialog). T257: its idle fee, read-only.
 */
import { Button, Card, Loader, SimpleGrid, Title } from '@mantine/core';
import { IconFileTypePdf } from '@tabler/icons-react';
import { Link, useParams } from 'react-router';
import { useTariffPlanQuery } from '../../core/api/api';
import { when } from '../../core/format/time';
import {
  dayLabel,
  effectiveText,
  personName,
  PLAN_STATE,
  planCode,
  planScope,
  planTitle,
  priceRange,
  pricingError,
} from '../../features/pricing/format';
import { IdleFeeCard } from '../../features/pricing/IdleFeeCard';
import { ScheduleTable } from '../../features/pricing/ScheduleTable';
import { TariffPrintSheet } from '../../features/pricing/TariffPrintSheet';
import { usePricingScope, type PricingRole } from '../../features/pricing/usePricingScope';
import { Notice } from '../../ui/Notice';
import { PageHeader, Section } from '../../ui/PageHeader';
import { usePrintPdf } from '../../ui/print';
import { StatusBadge } from '../../ui/StatusBadge';

export function TariffPlanPage({ role }: { role: PricingRole }) {
  const { id = '' } = useParams();
  const scope = usePricingScope(role);
  const ready = !scope.loading && !scope.missing;
  const { data: plan, error } = useTariffPlanQuery(
    { id, ...(scope.operatorId ? { operatorId: scope.operatorId } : {}) },
    { skip: !ready },
  );
  const pdf = usePrintPdf();
  const crumbs = [
    { label: 'Bảng giá & khuyến mãi' },
    { label: 'Biểu giá', to: `${scope.base}/tariffs` },
  ];
  if (scope.missing) return <Notice tone="warn">{scope.missing}</Notice>;
  if (error && !plan)
    return (
      <>
        <PageHeader crumbs={crumbs} title="Biểu giá" />
        <Notice tone="error">{pricingError(error)}</Notice>
      </>
    );
  if (!plan) return <Loader size="sm" aria-label="Đang tải…" />;

  const [label, tone] = PLAN_STATE[plan.state];
  const replaced = plan.state === 'replaced';
  const info: [string, string][] = [
    ['Mã', planCode(plan)],
    ['Phạm vi', planScope(plan)],
    [
      'Hiệu lực',
      replaced
        ? `từ ${dayLabel(plan.effective_from)} (không áp dụng)`
        : `${effectiveText(plan)} · từ 00:00 giờ Việt Nam`,
    ],
    ['Số khung giờ', String(plan.band_count)],
    ['Giá', priceRange(plan)],
    ['Người tạo', `${personName(plan.created_by)} · ${when(plan.created_at)}`],
  ];

  return (
    <>
      <PageHeader
        crumbs={[...crumbs, { label: planCode(plan) }]}
        title={planTitle(plan)}
        subtitle={`${planScope(plan)} · từ ${dayLabel(plan.effective_from)}`}
        badges={<StatusBadge tone={tone}>{label}</StatusBadge>}
        actions={
          <Button
            type="button"
            variant="default"
            leftSection={<IconFileTypePdf size={16} aria-hidden="true" />}
            onClick={() => pdf.print(`bieu-gia-${plan.id}_${plan.effective_from}`)}
          >
            Xuất PDF
          </Button>
        }
      />
      {replaced && (
        <Notice tone="info">
          Biểu giá này bị thay trước ngày bắt đầu nên chưa từng được dùng để tính tiền
          {plan.replaced_at ? ` (lúc ${when(plan.replaced_at)})` : ''}:{' '}
          {plan.replaced_by ? (
            <>
              biểu giá{' '}
              <Link to={`${scope.base}/tariffs/${plan.replaced_by}`} className="cell-title">
                #{plan.replaced_by}
              </Link>{' '}
              bắt đầu cùng ngày.
            </>
          ) : (
            'trạm chuyển về giá chung từ ngày đó.'
          )}
        </Notice>
      )}
      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
        <Card component="section" className="tile" aria-label="Thông tin biểu giá">
          <Title order={2} className="tile-title">
            Thông tin
          </Title>
          <dl className="info-list">
            {info.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Section label="Khung giờ">
          <ScheduleTable
            periods={plan.periods}
            label="Khung giờ của biểu giá"
            highlightNow={plan.state === 'in_use'}
          />
        </Section>
        {plan.idle_fee && <IdleFeeCard fee={plan.idle_fee} />}
      </SimpleGrid>
      {pdf.job && (
        <TariffPrintSheet
          job={pdf.job}
          title={planTitle(plan)}
          items={[{ heading: planTitle(plan), plan }]}
        />
      )}
    </>
  );
}
