/**
 * T257 Pricing Lab for an Operator account (FR-24, TC-F19-02, BR-P59): try bands on past settled
 * sessions of the assigned sites, then "Dùng giá này" carries them to "Tạo biểu giá" of the site
 * being worked on. Nothing is saved here: no drafts, no publishing.
 *
 * "Dùng giá này" needs valid bands and a shown result (so: run on exactly the current input) for
 * the working site alone; a draft that loses money asks first. The screen starts again when the
 * working site changes (`key`).
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Group, Loader, Text } from '@mantine/core';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  useOperatorCompetitorPricesQuery,
  useOperatorLabVehicleModelsQuery,
  useOperatorSitesQuery,
  useSimulateOperatorPricingLabMutation,
  useTariffBoardQuery,
} from '../../core/api/api';
import { CompetitorPosition } from '../../features/pricing-lab/CompetitorPosition';
import { LabResults } from '../../features/pricing-lab/LabResults';
import {
  competitorRefs,
  evnPreset,
  fromApiPeriods,
  periodsKey,
  toApiPeriods,
  type LabPeriodForm,
  type LabSimInput,
} from '../../features/pricing-lab/model';
import { PeriodsEditor } from '../../features/pricing-lab/PeriodsEditor';
import {
  chosenKwh,
  EMPTY_100KM,
  Per100kmPanel,
  type Per100kmState,
} from '../../features/pricing-lab/Per100kmPanel';
import {
  labDraftSchema,
  type LabDraftForm,
  type LabDraftValues,
} from '../../features/pricing-lab/schema';
import { SimulationForm } from '../../features/pricing-lab/SimulationForm';
import {
  blankPeriods,
  initialSim,
  labError,
  useLabSimulation,
  useUnsavedWarning,
} from '../../features/pricing-lab/useLabSimulation';
import { pricingError, vnd, vnDate } from '../../features/pricing/format';
import { handoffState } from '../../features/pricing/labHandoff';
import { usePricingScope } from '../../features/pricing/usePricingScope';
import { Notice } from '../../ui/Notice';
import { PageHeader, Section } from '../../ui/PageHeader';

const keyOf = (rows: readonly LabPeriodForm[]) => periodsKey(toApiPeriods(rows));

export function OperatorPricingLabPage() {
  const { ownSite, missing } = usePricingScope('operator');
  if (ownSite) return <Lab key={ownSite.id} ownSite={ownSite} />;
  if (missing) return <Notice tone="warn">{missing}</Notice>;
  return <Loader size="sm" aria-label="Đang tải…" />;
}

function Lab({ ownSite }: { ownSite: { id: string; label: string } }) {
  const navigate = useNavigate();
  const sites = useOperatorSitesQuery();
  const board = useTariffBoardQuery({ siteId: ownSite.id });
  const competitors = useOperatorCompetitorPricesQuery();
  const vehicles = useOperatorLabVehicleModelsQuery();
  const [simulate, simulation] = useSimulateOperatorPricingLabMutation();

  // The lab's schema has a start date; here the date is chosen later, in "Tạo biểu giá".
  const form = useForm<LabDraftForm, unknown, LabDraftValues>({
    resolver: zodResolver(labDraftSchema),
    mode: 'onTouched',
    defaultValues: { effective_from: vnDate(1), periods: blankPeriods() },
  });
  const values = form.watch();
  const periods = values.periods ?? [];
  // Bands as last filled in by the screen; anything else was typed.
  const [baseline, setBaseline] = useState(() => keyOf(periods));
  const typed = keyOf(periods) !== baseline;
  useUnsavedWarning(typed);
  const [sim, setSim] = useState<LabSimInput>(() => initialSim([ownSite.id]));
  const [km, setKm] = useState<Per100kmState>(EMPTY_100KM);
  const [ask, setAsk] = useState<{ title: string; rows: LabPeriodForm[] } | null>(null);
  const [confirmLoss, setConfirmLoss] = useState(false);
  const evnRef = useRef<HTMLButtonElement>(null);
  const useBtnRef = useRef<HTMLButtonElement>(null);
  /** A closed question unmounts; nothing puts the focus back by itself. */
  const focus = (ref: { current: HTMLButtonElement | null }) =>
    setTimeout(() => ref.current?.focus(), 0);
  const lab = useLabSimulation({
    periods,
    sim,
    validate: () => form.trigger('periods'),
    simulate,
  });
  const { result } = lab;

  function fill(rows: LabPeriodForm[]) {
    form.setValue('periods', rows, { shouldDirty: true });
    form.clearErrors();
    setBaseline(keyOf(rows));
  }
  const fillOrAsk = (title: string, rows: LabPeriodForm[]) =>
    typed ? setAsk({ title, rows }) : fill(rows);
  // The price in force at the site: its own, else the company default. currentData, not data: never
  // another site's board.
  const shownBoard = board.currentData;
  const current = shownBoard?.site?.current ?? shownBoard?.default.current;

  const missingStep = !labDraftSchema.safeParse(values).success
    ? 'Nhập đủ giá và khung giờ hợp lệ trước.'
    : sim.siteIds.length !== 1 || sim.siteIds[0] !== ownSite.id
      ? `Chỉ chọn trạm ${ownSite.label} rồi mô phỏng lại.`
      : !result
        ? 'Chạy mô phỏng với bộ giá đang nhập trước.'
        : null;
  const margin = result?.data.totals.draft.gross_margin_vnd ?? 0;
  const use = () =>
    void navigate(`/operator/tariffs?site=${ownSite.id}`, {
      state: handoffState({ siteId: ownSite.id, periods }),
    });

  const refs = competitorRefs(competitors.data?.items ?? []);
  const models = vehicles.data?.items ?? [];
  const avgPrice = result?.data.totals.draft.avg_price_per_kwh_vnd ?? null;

  return (
    <div className="pricing-lab">
      <PageHeader
        crumbs={[{ label: 'Bảng giá & khuyến mãi' }, { label: 'Pricing Lab' }]}
        title="Pricing Lab"
        subtitle="Thử bộ giá mới trên các phiên đã quyết toán của trạm được gán, so với giá EVN và đối thủ, rồi dùng để tạo biểu giá cho trạm."
      />
      <Section label="Bộ giá" title="Bộ giá thử">
        <Group gap="sm" mb="sm">
          <Button
            ref={evnRef}
            type="button"
            size="compact-sm"
            variant="default"
            onClick={() => fillOrAsk('Thay bằng khung giờ EVN?', evnPreset())}
          >
            Khung giờ EVN
          </Button>
          <Button
            type="button"
            size="compact-sm"
            variant="default"
            disabled={!current}
            title={
              current
                ? undefined
                : board.error
                  ? 'Không tải được giá đang áp'
                  : !shownBoard
                    ? 'Đang tải giá đang áp của trạm'
                    : 'Trạm chưa có giá đang áp'
            }
            onClick={() =>
              current && fillOrAsk('Thay bằng giá đang áp?', fromApiPeriods(current.periods))
            }
          >
            Từ giá đang áp
          </Button>
        </Group>
        <p className="muted small">
          Mỗi thứ trong tuần phải được các khung phủ kín 00:00–24:00, không chồng nhau. Giá đã gồm
          VAT, số nguyên 0–100.000 ₫/kWh.
        </p>
        <PeriodsEditor form={form} />
        <p className="small">Bộ giá này chưa được lưu và không ảnh hưởng giá đang thu.</p>
      </Section>

      <Section label="Mô phỏng">
        {sites.error && (
          <Notice tone="error" label="Lỗi danh sách trạm">
            Không tải được danh sách trạm: {pricingError(sites.error)}{' '}
            <Button
              type="button"
              size="compact-xs"
              variant="default"
              onClick={() => void sites.refetch()}
            >
              Tải lại
            </Button>
          </Notice>
        )}
        {sites.isLoading ? (
          <Loader size="sm" aria-label="Đang tải danh sách trạm…" />
        ) : (
          <SimulationForm
            value={sim}
            onChange={setSim}
            // Without the list the working site can still be simulated.
            sites={
              sites.data
                ? sites.data.items.map((s) => ({
                    id: s.id,
                    label: `${s.site_code} · ${s.site_name}`,
                    ownPrice: false,
                  }))
                : [{ ...ownSite, ownPrice: false }]
            }
            allSitesLabel="Mọi trạm được gán"
            showDefaultOnly={false}
            onDefaultOnly={() => {}}
            running={simulation.isLoading}
            problem={lab.problem}
            onRun={() => void lab.run()}
          />
        )}
        {lab.failed !== null && <Notice tone="error">{labError(lab.failed)}</Notice>}
      </Section>

      {result && <LabResults data={result.data} kwh100={chosenKwh(km, models)} refs={refs} />}

      <Section label="Chi phí 100 km so với xăng">
        {vehicles.error && (
          <Notice tone="error">
            Không tải được danh sách mẫu xe: {pricingError(vehicles.error)}. Vẫn nhập được kWh/100
            km.
          </Notice>
        )}
        <Per100kmPanel value={km} onChange={setKm} models={models} avgPrice={avgPrice} />
      </Section>

      <Section label="So với đối thủ">
        {competitors.error ? (
          <Notice tone="error">{pricingError(competitors.error)}</Notice>
        ) : (
          <CompetitorPosition price={avgPrice} refs={refs} link={null} />
        )}
      </Section>

      <Section label="Dùng bộ giá">
        <Group gap="sm">
          <Button
            ref={useBtnRef}
            type="button"
            disabled={!!missingStep}
            onClick={() => (margin < 0 ? setConfirmLoss(true) : use())}
          >
            Dùng giá này
          </Button>
          <Text size="sm">
            {missingStep ?? `Mở form "Tạo biểu giá" của trạm ${ownSite.label} với bộ giá này.`}
          </Text>
        </Group>
      </Section>

      {ask && (
        <ConfirmDialog
          title={ask.title}
          confirmLabel="Thay khung giờ"
          danger
          onCancel={() => {
            setAsk(null);
            focus(evnRef);
          }}
          onConfirm={() => {
            fill(ask.rows);
            setAsk(null);
            focus(evnRef);
          }}
        >
          <Text size="sm">Bộ giá đang nhập sẽ mất.</Text>
        </ConfirmDialog>
      )}
      {confirmLoss && (
        <ConfirmDialog
          title="Dùng bộ giá đang lỗ?"
          confirmLabel="Vẫn dùng giá này"
          danger
          onCancel={() => {
            setConfirmLoss(false);
            focus(useBtnRef);
          }}
          onConfirm={use}
        >
          <Text size="sm">
            Theo kết quả mô phỏng, lãi gộp của bộ giá này là {vnd(margin)}, tức là lỗ so với tiền
            điện EVN.
          </Text>
        </ConfirmDialog>
      )}
    </div>
  );
}
