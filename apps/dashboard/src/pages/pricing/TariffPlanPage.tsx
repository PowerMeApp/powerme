/**
 * T210c one tariff plan (/admin/tariffs/:id, /operator/tariffs/:id): general information (scope,
 * state, dates, who created / changed it), its bands, every time it was put in use, and the same
 * actions as its list row (edit, put in use, copy, delete), each explained when not allowed.
 */
import { Button, Card, Group, Loader, SimpleGrid, Table, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { useTariffPlanQuery } from '../../core/api/api';
import { when } from '../../core/format/time';
import {
  dayLabel,
  effectiveText,
  personName,
  PLAN_STATE,
  planScope,
  priceRange,
  pricingError,
} from '../../features/pricing/format';
import {
  ActivatePlanDialog,
  activateLabel,
  DeletePlanDialog,
} from '../../features/pricing/PlanDialogs';
import { ScheduleTable } from '../../features/pricing/ScheduleTable';
import { TariffPlanDialog, type PlanDialogMode } from '../../features/pricing/TariffPlanDialog';
import { planActions } from '../../features/pricing/TariffPlanList';
import { usePricingScope, type PricingRole } from '../../features/pricing/usePricingScope';
import { DataTable } from '../../ui/DataTable';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader, Section } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';

type Dialog = { kind: 'form'; mode: PlanDialogMode } | { kind: 'activate' } | { kind: 'delete' };

export function TariffPlanPage({ role }: { role: PricingRole }) {
  const { id = '' } = useParams();
  // A new id (copy, link) starts a fresh page: dialogs and notes do not carry over.
  return <PlanPage key={id} id={id} role={role} />;
}

function PlanPage({ id, role }: { id: string; role: PricingRole }) {
  const navigate = useNavigate();
  const location = useLocation();
  const scope = usePricingScope(role);
  const ready = !scope.loading && !scope.missing;
  const { data: plan, error } = useTariffPlanQuery(
    { id, ...(scope.operatorId ? { operatorId: scope.operatorId } : {}) },
    { skip: !ready },
  );
  const [note, setNote] = useState<Note>(null);
  // A copy saved with "Lưu và áp dụng…" lands here with its "put in use" dialog open.
  const [dialog, setDialog] = useState<Dialog | null>(() =>
    (location.state as { activate?: boolean } | null)?.activate ? { kind: 'activate' } : null,
  );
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
  const can = planActions(plan);
  const done = (text: string) => {
    setDialog(null);
    setNote({ tone: 'ok', text });
  };
  const open = (d: Dialog) => {
    setNote(null);
    setDialog(d);
  };
  const info: [string, string][] = [
    ['Phạm vi', planScope(plan)],
    ['Hiệu lực', effectiveText(plan)],
    ['Số khung giờ', String(plan.band_count)],
    ['Giá', priceRange(plan)],
    ['Người tạo', `${personName(plan.created_by)} · ${when(plan.created_at)}`],
    ['Sửa lần cuối', `${personName(plan.updated_by)} · ${when(plan.updated_at)}`],
  ];
  // Why an action is missing, so the page never just hides it silently.
  const reasons = [
    !plan.can_edit &&
      (plan.scope === 'default'
        ? 'Biểu giá chung do quản trị viên đặt, trạm chỉ xem (có thể nhân bản thành giá riêng).'
        : 'Bạn không sửa được biểu giá này.'),
    plan.can_edit &&
      plan.locked &&
      'Biểu giá đã được dùng để tính tiền: chỉ đổi được tên, không đổi khung giờ và không xoá.',
  ].filter((r): r is string => !!r);

  return (
    <>
      <PageHeader
        crumbs={[...crumbs, { label: plan.name }]}
        title={plan.name}
        badges={<StatusBadge tone={tone}>{label}</StatusBadge>}
        actions={
          <Group gap="xs">
            {can.edit && (
              <Button
                type="button"
                variant="light"
                onClick={() => open({ kind: 'form', mode: { kind: 'edit', plan } })}
              >
                Sửa
              </Button>
            )}
            {can.activate && (
              <Button type="button" onClick={() => open({ kind: 'activate' })}>
                {activateLabel(plan)}
              </Button>
            )}
            <Button
              type="button"
              variant="default"
              onClick={() =>
                open({
                  kind: 'form',
                  mode: {
                    kind: 'create',
                    from: plan,
                    siteId: role === 'admin' ? plan.site_id : null,
                  },
                })
              }
            >
              Nhân bản
            </Button>
            {can.remove && (
              <Button
                type="button"
                variant="light"
                color="danger"
                onClick={() => open({ kind: 'delete' })}
              >
                Xoá
              </Button>
            )}
          </Group>
        }
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {reasons.map((r) => (
        <Notice key={r} tone="info">
          {r}
        </Notice>
      ))}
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
      </SimpleGrid>
      <Section label="Các lần áp dụng">
        {plan.ranges.length === 0 ? (
          <Text size="sm" c="dimmed">
            Chưa áp dụng lần nào (nháp). Bấm "{activateLabel(plan)}" để chọn ngày bắt đầu.
          </Text>
        ) : (
          <DataTable label="Các lần áp dụng" minWidth={420} maxHeight="none">
            <Table.Thead>
              <Table.Tr>
                <Table.Th scope="col">Từ ngày</Table.Th>
                <Table.Th scope="col">Đến ngày</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {plan.ranges.map((r) => (
                <Table.Tr key={r.effective_from}>
                  <Table.Td>{dayLabel(r.effective_from)}</Table.Td>
                  <Table.Td>{r.effective_to ? dayLabel(r.effective_to) : 'nay'}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </DataTable>
        )}
      </Section>
      {dialog?.kind === 'form' && (
        <TariffPlanDialog
          scope={scope}
          mode={dialog.mode}
          onCancel={() => setDialog(null)}
          onDone={(saved, apply, text) => {
            if (saved.id !== plan.id) {
              // A copy: go to the new plan (its "put in use" dialog opens there if asked).
              setDialog(null);
              return navigate(`${scope.base}/tariffs/${saved.id}`, { state: { activate: apply } });
            }
            if (apply) return setDialog({ kind: 'activate' });
            done(text);
          }}
        />
      )}
      {dialog?.kind === 'activate' && (
        <ActivatePlanDialog
          scope={scope}
          plan={plan}
          onCancel={() => setDialog(null)}
          onDone={done}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeletePlanDialog
          scope={scope}
          plan={plan}
          onCancel={() => setDialog(null)}
          onDone={() => navigate(`${scope.base}/tariffs`)}
        />
      )}
    </>
  );
}
