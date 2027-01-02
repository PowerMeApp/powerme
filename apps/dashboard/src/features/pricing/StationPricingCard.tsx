/**
 * T210c "Giá & khuyến mãi" tile of a station page (Operator FE-07, Admin T173): the price the
 * station charges today (its own plan, or the company default when it has none, the same choice as
 * billing's `tariffScope`) with the band in force now, what is queued next, and the promotions that
 * run now or soon (they are company-wide, so every station has them). Links go to the plan and to
 * the "Biểu giá" / "Khuyến mãi" pages.
 */
import { Card, Group, Stack, Text, Title } from '@mantine/core';
import { IconTag } from '@tabler/icons-react';
import { Link } from 'react-router';
import { usePromotionsQuery, useTariffBoardQuery } from '../../core/api/api';
import { when } from '../../core/format/time';
import { Notice } from '../../ui/Notice';
import { StatusBadge } from '../../ui/StatusBadge';
import { useSoleOperator } from '../operators/useSoleOperator';
import {
  dayLabel,
  discountText,
  effectiveText,
  planCode,
  pricingError,
  promotionStatus,
} from './format';
import { ScheduleTable } from './ScheduleTable';

export function StationPricingCard({
  role,
  siteId,
}: {
  role: 'admin' | 'operator';
  siteId: string;
}) {
  const sole = useSoleOperator({ skip: role !== 'admin' });
  const operatorId = role === 'admin' ? sole.operator?.id : undefined;
  const skip = role === 'admin' && !operatorId;
  const base = role === 'admin' ? '/admin' : '/operator';
  const board = useTariffBoardQuery({ ...(operatorId ? { operatorId } : {}), siteId }, { skip });
  const running = usePromotionsQuery(
    { ...(operatorId ? { operatorId } : {}), state: 'running', page_size: 5 },
    { skip },
  );
  const upcoming = usePromotionsQuery(
    { ...(operatorId ? { operatorId } : {}), state: 'upcoming', page_size: 5 },
    { skip },
  );
  // A promotion that starts while the page is open can come back in both lists.
  const promos = [...(running.data?.items ?? []), ...(upcoming.data?.items ?? [])].filter(
    (p, i, all) => all.findIndex((x) => x.id === p.id) === i,
  );
  const data = board.data;
  const plan = data?.site?.current ?? data?.default.current ?? null;
  const own = !!data?.site?.current;
  const next = data?.site?.upcoming[0];

  return (
    <Card component="section" aria-label="Giá và khuyến mãi của trạm" className="tile">
      <Group gap="xs" className="tile-head">
        <IconTag size={18} aria-hidden="true" />
        <Title order={2} className="tile-title">
          Giá &amp; khuyến mãi
        </Title>
      </Group>
      <Stack gap="sm">
        {board.error && !data ? (
          <Notice tone="error">{pricingError(board.error)}</Notice>
        ) : !data ? null : plan ? (
          <>
            <Group gap="xs" wrap="wrap">
              <Text size="sm">Giá đang áp dụng:</Text>
              <Link to={`${base}/tariffs/${plan.id}`} className="cell-title">
                {planCode(plan)}
              </Link>
              <StatusBadge tone={own ? 'ok' : 'muted'}>
                {own ? 'Giá riêng của trạm' : 'Giá chung công ty'}
              </StatusBadge>
            </Group>
            <Text size="xs" c="dimmed">
              Hiệu lực {effectiveText(plan)}
            </Text>
            <ScheduleTable periods={plan.periods} label="Khung giờ giá của trạm" highlightNow />
            {next && (
              <Text size="sm">
                Sắp áp dụng:{' '}
                <Link to={`${base}/tariffs/${next.id}`} className="cell-title">
                  {planCode(next)}
                </Link>{' '}
                từ {dayLabel(next.effective_from)}
              </Text>
            )}
          </>
        ) : (
          <Notice tone="warn" role="note">
            Trạm chưa có giá riêng và công ty chưa có giá chung: tài xế chưa sạc được.
          </Notice>
        )}
        <div>
          <Text size="sm" fw={600}>
            Khuyến mãi đang và sắp áp dụng
          </Text>
          {promos.length === 0 ? (
            <Text size="sm" c="dimmed">
              Không có khuyến mãi nào đang hoặc sắp chạy.
            </Text>
          ) : (
            <ul className="plain-list" aria-label="Khuyến mãi của trạm">
              {promos.map((p) => {
                const [label, tone] = promotionStatus(p);
                return (
                  <li key={p.id}>
                    <Group gap="xs" wrap="wrap">
                      <Link
                        className="cell-title"
                        to={`${base}/promotions?q=${encodeURIComponent(p.promotion_code)}&promo=${p.id}`}
                      >
                        {p.promotion_code}
                      </Link>
                      <span>giảm {discountText(p)}</span>
                      <StatusBadge tone={tone} size="sm">
                        {label}
                      </StatusBadge>
                      <Text size="xs" c="dimmed">
                        đến {when(p.valid_to)}
                      </Text>
                    </Group>
                  </li>
                );
              })}
            </ul>
          )}
          <Text size="xs" c="dimmed">
            Khuyến mãi áp dụng cho mọi trạm của công ty.
          </Text>
        </div>
        <Group gap="md">
          <Link
            to={`${base}/tariffs${role === 'admin' ? `?scope=site:${siteId}` : `?site=${siteId}`}`}
          >
            Quản lý biểu giá
          </Link>
          <Link to={`${base}/promotions`}>Xem tất cả khuyến mãi</Link>
        </Group>
      </Stack>
    </Card>
  );
}
