/**
 * T257 "Dùng giá này": the simulated bands travel from the Operator's Pricing Lab to "Tạo biểu giá"
 * in the router's history state (nothing is saved on the CSMS). History state outlives a reload and
 * may come from an older build, so it is read back with the lab's own schema.
 */
import { z } from 'zod';
import type { LabPeriodForm } from '../pricing-lab/model';
import { labDraftSchema } from '../pricing-lab/schema';
import { vnDate } from './format';

export interface LabPrices {
  /** The one site the bands were simulated on. */
  siteId: string;
  periods: LabPeriodForm[];
}

export const handoffState = (labPrices: LabPrices) => ({ labPrices });

const shape = z.object({
  labPrices: z.object({ siteId: z.string().regex(/^\d+$/), periods: z.unknown() }),
});

/** The bands in this history state, or null when there are none or they are not valid. */
export function readHandoff(state: unknown): LabPrices | null {
  const s = shape.safeParse(state);
  if (!s.success) return null;
  const { siteId, periods } = s.data.labPrices;
  const v = labDraftSchema.safeParse({ effective_from: vnDate(1), periods });
  return v.success ? { siteId, periods: v.data.periods } : null;
}
