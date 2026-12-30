/**
 * T257 Pricing Lab (Admin, UI-46, FR-24, TC-F19-01): draft a price (company default or one site,
 * bands per weekday), replay past settled sessions with it, and publish it as a new price version.
 *
 * What the screen knows:
 * - `saved` is the draft as the CSMS last returned it. The form has unsaved changes when its bands
 *   and date differ from `saved` by value (changing a price and back is no change).
 * - A simulation result is kept with the key of its whole input (bands, sites, dates,
 *   assumptions). It shows, and counts for publishing, only while that key matches the current
 *   input; otherwise it is hidden, not dropped. A late response for another input is ignored.
 * - "Công bố" needs a saved draft, no unsaved change, a shown result run on exactly the saved bands
 *   and, for a site's draft, run on that one site. Before the dialog opens and again on confirm the
 *   draft is read again; if someone else changed its bands or date, nothing is published.
 * - For a default-price draft the warnings by the margin need the sites and the sites with their
 *   own price in force: until both are loaded "Chỉ trạm dùng giá chung" and "Công bố" are locked
 *   (a load error shows with "Tải lại"). A site's draft does not depend on the own prices.
 * - Opening another draft, a new one, deleting the open one or filling the bands from a preset asks
 *   first when the form has unsaved changes; closing the tab asks through `beforeunload`.
 *   (A link to another screen is not caught: the app's router has no navigation blocker.)
 * - Focus: "Công bố" stays focusable while the draft is read again (a ref stops a second click), so
 *   closing the dialog with Escape or "Huỷ" puts focus back on it. When the dialog closes because
 *   the draft changed or is gone, focus goes to the notice that says so.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Group, Loader, NativeSelect, Text } from '@mantine/core';
import type { PricingLabSimulation, TariffVersion } from '@powerme/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field } from '../../components/Field';
import {
  SITE_PICKER_SIZE,
  useAdminVehicleModelsQuery,
  useCompetitorPricesQuery,
  useCreateTariffVersionMutation,
  useDeleteTariffVersionMutation,
  useLazyTariffVersionQuery,
  useListAdminSitesQuery,
  usePublishTariffVersionMutation,
  useSimulatePricingLabMutation,
  useSiteTariffsInUseQuery,
  useTariffBoardQuery,
  useTariffVersionsQuery,
  useUpdateTariffVersionMutation,
  type ApiError,
} from '../../core/api/api';
import { CompetitorPosition } from '../../features/pricing-lab/CompetitorPosition';
import { DRAFT_PAGE_SIZE, DraftList } from '../../features/pricing-lab/DraftList';
import { LabResults } from '../../features/pricing-lab/LabResults';
import {
  competitorRefs,
  DEFAULT_DAYS,
  evnPreset,
  fromApiPeriods,
  inputKey,
  MAX_SITES,
  periodsKey,
  simInputProblem,
  simRequest,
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
import { PublishDialog } from '../../features/pricing-lab/PublishDialog';
import {
  labDraftSchema,
  type LabDraftForm,
  type LabDraftValues,
} from '../../features/pricing-lab/schema';
import { SimulationForm, type LabSite } from '../../features/pricing-lab/SimulationForm';
import { ALL_DAYS, dayLabel, planScope, pricingError, vnDate } from '../../features/pricing/format';
import { usePricingScope } from '../../features/pricing/usePricingScope';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader, Section } from '../../ui/PageHeader';

const DEFAULT = 'default';
const blankPeriods = (): LabPeriodForm[] => [
  {
    band: 'normal',
    time_start: '00:00',
    time_end: '24:00',
    price_per_kwh_vnd: '',
    days: [...ALL_DAYS],
  },
];
const formOf = (v: TariffVersion): LabDraftForm => ({
  effective_from: v.effective_from,
  periods: fromApiPeriods(v.periods),
});
const keyOf = (f: { effective_from?: string; periods?: LabPeriodForm[] }) =>
  `${periodsKey(toApiPeriods(f.periods ?? []))}|${f.effective_from ?? ''}`;
const code = (err: unknown) => (err as Partial<ApiError> | undefined)?.code;
const status = (err: unknown) => (err as Partial<ApiError> | undefined)?.status;

function labError(err: unknown) {
  switch (code(err)) {
    case 'simulation_busy':
      return 'Có người đang chạy mô phỏng, thử lại sau vài giây.';
    case 'simulation_timeout':
      return 'Mô phỏng chạy quá lâu. Hãy thu hẹp khoảng ngày hoặc bớt số trạm rồi thử lại.';
    case 'site_not_found':
      return 'Có trạm đã chọn không còn tồn tại, hãy tải lại trang.';
    case 'tariff_gap_or_overlap':
      return 'Mỗi thứ trong tuần phải được các khung phủ kín 00:00–24:00, không chồng nhau.';
  }
  return pricingError(err);
}

interface Kept {
  inputKey: string;
  periodsKey: string;
  siteIds: string[];
  data: PricingLabSimulation;
}
interface Ask {
  title: string;
  text: string;
  confirmLabel: string;
  run: () => void;
}

export function PricingLabPage() {
  const scope = usePricingScope('admin');
  const operatorId = scope.operatorId;
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const drafts = useTariffVersionsQuery(
    { operator_id: operatorId!, page, page_size: DRAFT_PAGE_SIZE },
    { skip: !operatorId },
  );
  const sites = useListAdminSitesQuery(
    { operator_id: operatorId, page_size: SITE_PICKER_SIZE },
    { skip: !operatorId },
  );
  const ownPlans = useSiteTariffsInUseQuery(operatorId ?? '', { skip: !operatorId });
  const competitors = useCompetitorPricesQuery();
  const vehicles = useAdminVehicleModelsQuery('is_active=true&page_size=100');
  const [create, created] = useCreateTariffVersionMutation();
  const [update, updated] = useUpdateTariffVersionMutation();
  const [remove, removed] = useDeleteTariffVersionMutation();
  const [publish, published] = usePublishTariffVersionMutation();
  const [simulate, simulation] = useSimulatePricingLabMutation();
  const [fetchDraft, fetched] = useLazyTariffVersionQuery();

  const [saved, setSaved] = useState<TariffVersion | null>(null);
  const [scopeSite, setScopeSite] = useState(DEFAULT);
  const target = saved ? saved.site_id : scopeSite === DEFAULT ? null : scopeSite;
  const board = useTariffBoardQuery(
    { ...(operatorId ? { operatorId } : {}), ...(target ? { siteId: target } : {}) },
    { skip: !operatorId },
  );
  const [note, setNote] = useState<Note>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [deleting, setDeleting] = useState<TariffVersion | null>(null);
  const publishRef = useRef<HTMLButtonElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const opening = useRef(false);
  // After the dialog has left the page (it unmounts; nothing returns focus by itself).
  const focusPublish = () => setTimeout(() => publishRef.current?.focus(), 0);
  const focusNote = () => setTimeout(() => noteRef.current?.focus(), 0);

  const form = useForm<LabDraftForm, unknown, LabDraftValues>({
    resolver: zodResolver(labDraftSchema),
    mode: 'onTouched',
    defaultValues: { effective_from: vnDate(1), periods: blankPeriods() },
  });
  const values = form.watch();
  const [baseline, setBaseline] = useState(() => keyOf(form.getValues()));
  const formKey = keyOf(values);
  const unsaved = formKey !== baseline;

  const [sim, setSim] = useState<LabSimInput>(() => ({
    siteIds: [],
    from: vnDate(-(DEFAULT_DAYS - 1)),
    to: vnDate(0),
    voltage: 'low',
    efficiency: '95',
    vat: '',
  }));
  const [tried, setTried] = useState(false);
  const [kept, setKept] = useState<Kept | null>(null);
  const [failure, setFailure] = useState<{ inputKey: string; error: unknown } | null>(null);
  const [km, setKm] = useState<Per100kmState>(EMPTY_100KM);
  const currentKey = inputKey(simRequest(values.periods ?? [], sim));
  const latestKey = useRef(currentKey);
  useEffect(() => {
    latestKey.current = currentKey;
  }, [currentKey]);
  const result = kept && kept.inputKey === currentKey ? kept : null;
  const failed = failure && failure.inputKey === currentKey ? failure.error : null;

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  // ---- sites: who has its own price (a default price does not reach it) ----
  const own = useMemo(
    () =>
      new Set((ownPlans.currentData ?? []).map((p) => p.site_id).filter((x): x is string => !!x)),
    [ownPlans.currentData],
  );
  const allSites = sites.currentData?.items ?? [];
  // A default draft's scope warnings need both lists; without them nothing would be warned.
  const scopeBlocked = target
    ? null
    : sites.error || ownPlans.error
      ? 'Chưa tải được danh sách trạm hoặc các trạm đang áp giá riêng nên chưa kiểm được phạm vi kết quả: bấm "Tải lại" ở phần Mô phỏng.'
      : !sites.currentData || !ownPlans.currentData
        ? 'Đang tải danh sách trạm và các trạm đang áp giá riêng, chưa kiểm được phạm vi kết quả.'
        : null;
  const labSites: LabSite[] = allSites.map((s) => ({
    id: s.site_id,
    label: `${s.site_code} · ${s.site_name}`,
    ownPrice: own.has(s.site_id),
  }));
  const siteName = (id: string) => {
    const s = allSites.find((x) => x.site_id === id);
    return s ? `${s.site_code} · ${s.site_name}` : `#${id}`;
  };
  const scopeText = target ? `Giá riêng · ${siteName(target)}` : 'Giá chung công ty';

  // ---- loading a draft into the form ----
  function load(v: TariffVersion | null, siteForNew: string = DEFAULT) {
    const next = v ? formOf(v) : { effective_from: vnDate(1), periods: blankPeriods() };
    form.reset(next);
    setBaseline(keyOf(next));
    setSaved(v);
    setScopeSite(v ? (v.site_id ?? DEFAULT) : siteForNew);
    // A site's draft simulates that site; leaving one for a default or new draft drops it. A default
    // draft loaded again (e.g. after saving) keeps the sites the user ticked.
    if (v?.site_id) setSim((s) => ({ ...s, siteIds: [v.site_id!] }));
    else if (target) setSim((s) => ({ ...s, siteIds: [] }));
  }
  /** Runs `run` at once, or after asking when the form has unsaved changes. */
  function guard(title: string, confirmLabel: string, run: () => void) {
    if (!unsaved) return run();
    setAsk({ title, confirmLabel, text: 'Các thay đổi chưa lưu của bộ giá đang mở sẽ mất.', run });
  }

  // currentData, not data: data keeps the previous scope's board while the new one loads.
  const shownBoard = board.currentData;
  const current = target
    ? (shownBoard?.site?.current ?? shownBoard?.default.current)
    : shownBoard?.default.current;
  const fillEvn = () =>
    guard('Thay bằng khung giờ EVN?', 'Thay khung giờ', () =>
      form.setValue('periods', evnPreset(), { shouldDirty: true }),
    );
  const fillCurrent = () =>
    current &&
    guard('Thay bằng giá đang áp?', 'Thay khung giờ', () =>
      form.setValue('periods', fromApiPeriods(current.periods), { shouldDirty: true }),
    );

  // ---- save ----
  const saving = created.isLoading || updated.isLoading;
  const save = form.handleSubmit(async (v) => {
    setNote(null);
    const periods = toApiPeriods(v.periods);
    const res = saved
      ? await update({ id: saved.id, effective_from: v.effective_from, periods })
      : await create({
          operator_id: operatorId!,
          site_id: target,
          effective_from: v.effective_from,
          periods,
        });
    if ('error' in res) {
      if (saved && status(res.error) === 404) {
        setNote({
          tone: 'error',
          text: 'Nháp này đã bị xoá. Các khung đang nhập vẫn giữ trên màn, có thể lưu thành nháp mới.',
        });
        setSaved(null);
        setBaseline('');
        return;
      }
      if (code(res.error) === 'tariff_version_immutable') {
        setNote({ tone: 'error', text: 'Nháp này vừa được công bố nên không sửa được nữa.' });
        return;
      }
      setNote({ tone: 'error', text: pricingError(res.error) });
      return;
    }
    load(res.data);
    setNote({ tone: 'ok', text: `Đã lưu nháp #${res.data.id}.` });
  });

  // ---- simulate ----
  const simProblem = simInputProblem(sim);
  async function run() {
    setTried(true);
    const ok = await form.trigger('periods');
    if (!ok || simProblem) return;
    const req = simRequest(form.getValues('periods'), sim);
    const key = inputKey(req);
    const r = await simulate(req);
    // A response for an input the screen no longer shows: keep what is kept.
    if (latestKey.current !== key) return;
    if ('data' in r && r.data) {
      setKept({
        inputKey: key,
        periodsKey: periodsKey(req.periods),
        siteIds: (req.site_ids ?? []).map(String),
        data: r.data,
      });
      setFailure(null);
    } else if ('error' in r) setFailure({ inputKey: key, error: r.error });
  }
  function defaultOnly() {
    const ids = allSites.map((s) => s.site_id).filter((id) => !own.has(id));
    setSim((s) => ({ ...s, siteIds: ids.slice(0, MAX_SITES) }));
    if (ids.length > MAX_SITES)
      setNote({
        tone: 'warn',
        text: `Có ${ids.length} trạm dùng giá chung, mỗi lần mô phỏng tối đa ${MAX_SITES} trạm: đã chọn ${MAX_SITES} trạm đầu.`,
      });
  }

  // ---- scope of the shown result against the draft's ----
  // "Thiếu" compares with the sites SENT (every site when none ticked: never missing); a site sent
  // with no session in the range is only noted. "Giá riêng" compares with the sites IN the result
  // (by_site): only those move the margin.
  const sent = result
    ? result.siteIds.length
      ? result.siteIds
      : allSites.map((s) => s.site_id)
    : [];
  const priced = new Set(result?.data.by_site.map((s) => s.site_id) ?? []);
  const warnings: string[] = [];
  const notes: string[] = [];
  if (result && saved && !saved.site_id) {
    const withOwn = result.data.by_site.filter((s) => own.has(s.site_id));
    const missing = allSites
      .map((s) => s.site_id)
      .filter((id) => !own.has(id) && !sent.includes(id));
    if (withOwn.length)
      warnings.push(
        `Kết quả gồm ${withOwn.length} trạm đang có giá riêng (${withOwn.map((s) => siteName(s.site_id)).join(', ')}): giá chung mới không đổi giá của các trạm này, nên lãi gộp thực sẽ khác số trên.`,
      );
    if (missing.length)
      warnings.push(
        `Kết quả thiếu ${missing.length} trạm đang dùng giá chung (${missing.map(siteName).join(', ')}): giá mới cũng áp cho các trạm này.`,
      );
  }
  if (result && result.data.sessions_priced > 0) {
    const idle = sent.filter((id) => !priced.has(id)).length;
    if (idle) notes.push(`${idle} trạm không có phiên trong khoảng này.`);
  }

  // ---- publish ----
  const savedPeriodsKey = saved ? periodsKey(saved.periods) : null;
  const missingStep = !saved
    ? 'Lưu nháp trước khi công bố.'
    : unsaved
      ? 'Lưu các thay đổi trước khi công bố.'
      : !result || result.periodsKey !== savedPeriodsKey
        ? 'Chạy mô phỏng với bộ khung đang lưu trước khi công bố.'
        : saved.site_id && (result.siteIds.length !== 1 || result.siteIds[0] !== saved.site_id)
          ? `Đây là giá riêng của ${siteName(saved.site_id)}: chỉ chọn đúng trạm này khi mô phỏng rồi chạy lại.`
          : scopeBlocked;
  const min = vnDate(target ? 1 : 0);
  const [dialog, setDialog] = useState<{
    version: TariffVersion;
    date: string;
    dateError?: string;
    error?: string;
  } | null>(null);
  const replaced = dialog
    ? [
        ...((target ? shownBoard?.site?.upcoming : shownBoard?.default.upcoming) ?? []),
        ...((target ? shownBoard?.site?.current : shownBoard?.default.current)
          ? [(target ? shownBoard?.site?.current : shownBoard?.default.current)!]
          : []),
      ].find((p) => p.effective_from === dialog.date)
    : undefined;

  /**
   * Reads the draft again. Gone, published, or bands / date not those simulated and shown: says so,
   * loads what the CSMS has (or a new draft) and returns null; otherwise the fresh draft.
   */
  async function reread(): Promise<TariffVersion | null> {
    if (!saved || !result) return null;
    const r = await fetchDraft(saved.id);
    if (r.error || !r.data) {
      if (status(r.error) === 404) {
        setNote({ tone: 'error', text: `Nháp #${saved.id} đã bị xoá, không công bố được.` });
        load(null);
        void drafts.refetch();
      } else setNote({ tone: 'error', text: pricingError(r.error) });
      return null;
    }
    const fresh = r.data;
    if (fresh.status !== 'draft') {
      setNote({ tone: 'error', text: `Nháp #${fresh.id} đã được người khác công bố.` });
      load(null);
      void drafts.refetch();
      return null;
    }
    if (
      periodsKey(fresh.periods) !== result.periodsKey ||
      fresh.effective_from !== saved.effective_from
    ) {
      setNote({
        tone: 'warn',
        text: `Nháp #${fresh.id} vừa được người khác sửa nên chưa công bố. Đã nạp bản mới, hãy mô phỏng lại.`,
      });
      load(fresh);
      void drafts.refetch();
      return null;
    }
    return fresh;
  }
  async function openPublish() {
    if (opening.current) return;
    opening.current = true;
    try {
      setNote(null);
      const fresh = await reread();
      if (fresh)
        setDialog({
          version: fresh,
          date: fresh.effective_from < min ? min : fresh.effective_from,
        });
      else focusNote();
    } finally {
      opening.current = false;
    }
  }
  function cancelPublish() {
    setDialog(null);
    focusPublish();
  }
  async function confirmPublish() {
    if (!dialog) return;
    if (dialog.date < min)
      return setDialog({
        ...dialog,
        dateError: target
          ? `Giá riêng của trạm áp dụng sớm nhất từ ngày mai (${dayLabel(min)})`
          : `Chọn từ hôm nay (${dayLabel(min)})`,
      });
    const fresh = await reread();
    if (!fresh) {
      setDialog(null);
      focusNote();
      return;
    }
    const r = await publish({
      id: fresh.id,
      effective_from: dialog.date,
      expected_draft: { effective_from: fresh.effective_from, periods: fresh.periods },
    });
    if ('error' in r) {
      const c = code(r.error);
      if (c === 'effective_from_in_past' || c === 'schedule_in_use')
        return setDialog({ ...dialog, dateError: pricingError(r.error) });
      setDialog(null);
      focusNote();
      if (c === 'tariff_draft_changed') {
        setKept(null);
        const latest = await reread();
        if (latest) {
          load(latest);
          setNote({ tone: 'warn', text: 'Nháp đã thay đổi. Hãy mô phỏng lại trước khi công bố.' });
          void drafts.refetch();
        }
      } else if (c === 'tariff_version_immutable') {
        setNote({
          tone: 'error',
          text: 'Nháp này đã được người khác công bố. Danh sách nháp đã được tải lại.',
        });
        load(null);
        void drafts.refetch();
      } else if (status(r.error) === 404) {
        setNote({ tone: 'error', text: `Nháp #${fresh.id} đã bị xoá, không công bố được.` });
        load(null);
        void drafts.refetch();
      } else setNote({ tone: 'error', text: pricingError(r.error) });
      return;
    }
    navigate(`/admin/tariffs/${r.data.id}`);
  }

  async function confirmDelete() {
    if (!deleting) return;
    const v = deleting;
    const r = await remove(v.id);
    setDeleting(null);
    if ('error' in r && status(r.error) !== 404) {
      setNote({
        tone: 'error',
        text:
          code(r.error) === 'tariff_version_immutable'
            ? 'Nháp này đã được công bố, không xoá được.'
            : pricingError(r.error),
      });
      return;
    }
    if (saved?.id === v.id) load(null);
    setNote({ tone: 'ok', text: `Đã xoá nháp #${v.id}.` });
  }

  const crumbs = [{ label: 'Bảng giá & khuyến mãi' }, { label: 'Pricing Lab' }];
  if (scope.missing) return <Notice tone="warn">{scope.missing}</Notice>;
  if (!operatorId) return <Loader size="sm" aria-label="Đang tải…" />;
  const refs = competitorRefs(competitors.data?.items ?? []);
  const kwh100 = chosenKwh(km, vehicles.data?.items ?? []);

  return (
    <div className="pricing-lab">
      <PageHeader
        crumbs={crumbs}
        title="Pricing Lab"
        subtitle="Thử bộ giá mới trên các phiên đã quyết toán, so với giá EVN và đối thủ, rồi công bố thành phiên bản giá mới."
      />
      <div ref={noteRef} tabIndex={-1} className="lab-note">
        {note && (
          <Notice tone={note.tone} onClose={() => setNote(null)}>
            {note.text}
          </Notice>
        )}
      </div>
      <Section
        label="Bộ giá nháp"
        actions={
          <Button
            type="button"
            size="compact-sm"
            variant="default"
            onClick={() => guard('Tạo nháp mới?', 'Tạo nháp mới', () => load(null))}
          >
            Tạo nháp mới
          </Button>
        }
      >
        {drafts.error ? (
          <Notice tone="error">{pricingError(drafts.error)}</Notice>
        ) : !drafts.data ? (
          <Loader size="sm" aria-label="Đang tải…" />
        ) : (
          <DraftList
            items={drafts.data.items}
            total={drafts.data.total}
            page={page}
            onPage={setPage}
            openId={saved?.id ?? null}
            onOpen={(v) => guard(`Mở nháp #${v.id}?`, 'Mở nháp', () => load(v))}
            onDelete={setDeleting}
          />
        )}
      </Section>

      <Section label="Bộ giá" title={saved ? `Nháp #${saved.id}` : 'Nháp mới (chưa lưu)'}>
        <div className="lab-draft-head">
          <NativeSelect
            label="Phạm vi"
            description={saved ? 'Không đổi được sau khi lưu nháp.' : undefined}
            disabled={!!saved}
            value={saved ? (saved.site_id ?? DEFAULT) : scopeSite}
            onChange={(e) => setScopeSite(e.currentTarget.value)}
            data={[
              { value: DEFAULT, label: 'Giá chung công ty (mọi trạm không có giá riêng)' },
              ...allSites.map((s) => ({
                value: s.site_id,
                label: `Giá riêng · ${s.site_code} · ${s.site_name}`,
              })),
            ]}
          />
          <Field
            label="Ngày dự kiến áp dụng"
            error={form.formState.errors.effective_from?.message}
            hint="Chọn lại được khi công bố."
          >
            {(a11y) => (
              <input
                {...a11y}
                {...form.register('effective_from')}
                className="input"
                type="date"
                disabled={saving}
              />
            )}
          </Field>
        </div>
        <Group gap="sm" mb="sm">
          <Button
            type="button"
            size="compact-sm"
            variant="default"
            disabled={saving}
            onClick={fillEvn}
          >
            Khung giờ EVN
          </Button>
          <Button
            type="button"
            size="compact-sm"
            variant="default"
            disabled={saving || !current}
            title={
              current
                ? undefined
                : board.error
                  ? 'Không tải được giá đang áp'
                  : !shownBoard
                    ? 'Đang tải giá đang áp của phạm vi này'
                    : 'Phạm vi này chưa có giá đang áp'
            }
            onClick={fillCurrent}
          >
            Từ giá đang áp
          </Button>
        </Group>
        <p className="muted small">
          Mỗi thứ trong tuần phải được các khung phủ kín 00:00–24:00, không chồng nhau. Giá đã gồm
          VAT, số nguyên 0–100.000 ₫/kWh.
        </p>
        <PeriodsEditor form={form} disabled={saving} />
        <Group gap="sm" mt="sm">
          <Button type="button" loading={saving} disabled={saving} onClick={() => void save()}>
            {saved ? 'Lưu thay đổi' : 'Lưu nháp'}
          </Button>
          {unsaved && <Text size="sm">Có thay đổi chưa lưu.</Text>}
        </Group>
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
        {!target && ownPlans.error && (
          <Notice tone="error" label="Lỗi trạm đang áp giá riêng">
            Không tải được các trạm đang áp giá riêng, nên chưa biết trạm nào giá chung không áp
            tới: {pricingError(ownPlans.error)}{' '}
            <Button
              type="button"
              size="compact-xs"
              variant="default"
              onClick={() => void ownPlans.refetch()}
            >
              Tải lại
            </Button>
          </Notice>
        )}
        <SimulationForm
          value={sim}
          onChange={setSim}
          sites={labSites}
          showDefaultOnly={!target}
          onDefaultOnly={defaultOnly}
          defaultOnlyBlocked={
            !sites.currentData || !ownPlans.currentData
              ? sites.error || ownPlans.error
                ? 'Cần tải được danh sách trạm và các trạm đang áp giá riêng.'
                : 'Đang tải danh sách trạm và các trạm đang áp giá riêng…'
              : null
          }
          running={simulation.isLoading}
          problem={tried ? simProblem : null}
          onRun={() => void run()}
        />
        <p className="muted small">Mô phỏng được cả khi chưa lưu nháp, theo các khung đang nhập.</p>
        {failed !== null && <Notice tone="error">{labError(failed)}</Notice>}
      </Section>

      {result && (
        <LabResults
          data={result.data}
          kwh100={kwh100}
          refs={refs}
          {...(!target ? { ownPriceSites: own } : {})}
        />
      )}

      <Section label="Chi phí 100 km so với xăng">
        <Per100kmPanel
          value={km}
          onChange={setKm}
          models={vehicles.data?.items ?? []}
          avgPrice={result?.data.totals.draft.avg_price_per_kwh_vnd ?? null}
        />
      </Section>

      <Section label="So với đối thủ">
        {competitors.error ? (
          <Notice tone="error">{pricingError(competitors.error)}</Notice>
        ) : (
          <CompetitorPosition
            price={result?.data.totals.draft.avg_price_per_kwh_vnd ?? null}
            refs={refs}
          />
        )}
      </Section>

      <Section label="Công bố">
        <Group gap="sm">
          <Button
            ref={publishRef}
            type="button"
            // Not disabled while the draft is read again: a disabled button drops the focus.
            disabled={!!missingStep}
            aria-busy={(fetched.isFetching && !dialog) || undefined}
            onClick={() => void openPublish()}
          >
            Công bố
          </Button>
          {missingStep && <Text size="sm">{missingStep}</Text>}
        </Group>
        {saved && (
          <p className="muted small">
            {planScope(saved)} · dự kiến từ {dayLabel(saved.effective_from)}.
          </p>
        )}
      </Section>

      {dialog && result && (
        <PublishDialog
          scopeText={scopeText}
          date={dialog.date}
          onDate={(d) => setDialog({ ...dialog, date: d, dateError: undefined })}
          min={min}
          dateError={dialog.dateError}
          error={dialog.error}
          replaced={replaced}
          totals={result.data.totals}
          sessionsPriced={result.data.sessions_priced}
          warnings={warnings}
          notes={notes}
          busy={published.isLoading || fetched.isFetching}
          onConfirm={() => void confirmPublish()}
          onCancel={cancelPublish}
        />
      )}
      {ask && (
        <ConfirmDialog
          title={ask.title}
          confirmLabel={ask.confirmLabel}
          danger
          onCancel={() => setAsk(null)}
          onConfirm={() => {
            const go = ask.run;
            setAsk(null);
            go();
          }}
        >
          <Text size="sm">{ask.text}</Text>
        </ConfirmDialog>
      )}
      {deleting && (
        <ConfirmDialog
          title={`Xoá nháp #${deleting.id}?`}
          confirmLabel="Xoá nháp"
          danger
          busy={removed.isLoading}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void confirmDelete()}
        >
          <Text size="sm">
            {planScope(deleting)} · dự kiến từ {dayLabel(deleting.effective_from)}. Nháp đã xoá
            không khôi phục được.
            {saved?.id === deleting.id && unsaved
              ? ' Nháp này đang mở và có thay đổi chưa lưu, các thay đổi đó cũng mất.'
              : ''}
          </Text>
        </ConfirmDialog>
      )}
    </div>
  );
}
