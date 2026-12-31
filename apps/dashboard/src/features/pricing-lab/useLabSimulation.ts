/**
 * T257 one Pricing Lab simulation, shared by the Admin and the Operator screen. The result is kept
 * with the key of its whole input (bands, sites, dates, assumptions). It shows only while that key
 * matches the current input; otherwise it is hidden, not dropped. A late response for another input
 * is ignored; a failure shows by the same rule. The screen passes the API call: no route here.
 */
import type { PricingLabSimulation, PricingLabSimulationRequest } from '@powerme/shared';
import { useEffect, useRef, useState } from 'react';
import type { ApiError } from '../../core/api/api';
import { ALL_DAYS, pricingError, vnDate } from '../pricing/format';
import {
  DEFAULT_DAYS,
  inputKey,
  periodsKey,
  simInputProblem,
  simRequest,
  type LabPeriodForm,
  type LabSimInput,
} from './model';

export interface LabRun {
  inputKey: string;
  periodsKey: string;
  /** Sites sent; empty = every site. */
  siteIds: string[];
  data: PricingLabSimulation;
}

/** One band for the whole week, price left for the user. */
export const blankPeriods = (): LabPeriodForm[] => [
  {
    band: 'normal',
    time_start: '00:00',
    time_end: '24:00',
    price_per_kwh_vnd: '',
    days: [...ALL_DAYS],
  },
];

/** The last 30 days, low voltage, 95 %, the VAT rate in force. */
export const initialSim = (siteIds: string[] = []): LabSimInput => ({
  siteIds,
  from: vnDate(-(DEFAULT_DAYS - 1)),
  to: vnDate(0),
  voltage: 'low',
  efficiency: '95',
  vat: '',
});

export function labError(err: unknown) {
  switch ((err as Partial<ApiError> | undefined)?.code) {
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

/** Closing or reloading the tab asks first while `unsaved`. */
export function useUnsavedWarning(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);
}

export function useLabSimulation({
  periods,
  sim,
  validate,
  simulate,
}: {
  periods: readonly LabPeriodForm[];
  sim: LabSimInput;
  /** Checks the bands and shows their problems on the form. */
  validate: () => Promise<boolean>;
  simulate: (
    req: PricingLabSimulationRequest,
  ) => PromiseLike<{ data?: PricingLabSimulation; error?: unknown }>;
}) {
  const [tried, setTried] = useState(false);
  const [kept, setKept] = useState<LabRun | null>(null);
  const [failure, setFailure] = useState<{ inputKey: string; error: unknown } | null>(null);
  const req = simRequest(periods, sim);
  const currentKey = inputKey(req);
  const latestKey = useRef(currentKey);
  useEffect(() => {
    latestKey.current = currentKey;
  }, [currentKey]);
  const problem = simInputProblem(sim);

  async function run() {
    setTried(true);
    const ok = await validate();
    if (!ok || problem) return;
    const r = await simulate(req);
    // A response for an input the screen no longer shows: keep what is kept.
    if (latestKey.current !== currentKey) return;
    if (r.data) {
      setKept({
        inputKey: currentKey,
        periodsKey: periodsKey(req.periods),
        siteIds: (req.site_ids ?? []).map(String),
        data: r.data,
      });
      setFailure(null);
    } else setFailure({ inputKey: currentKey, error: r.error });
  }

  return {
    result: kept?.inputKey === currentKey ? kept : null,
    failed: failure?.inputKey === currentKey ? failure.error : null,
    /** What is wrong with the inputs, once a run was tried. */
    problem: tried ? problem : null,
    run,
    clear: () => setKept(null),
  };
}
