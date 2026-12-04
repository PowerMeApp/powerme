export const TARIFF_TODAY = `(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

export function tariffScope(site: string, day = TARIFF_TODAY): string {
  return `t.effective_from<=${day} AND (t.effective_to IS NULL OR t.effective_to>=${day})
    AND (t.site_id=${site} OR (t.site_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM tariff_periods local_tariff
      WHERE local_tariff.operator_id=t.operator_id AND local_tariff.site_id=${site}
        AND local_tariff.effective_from<=${day}
        AND (local_tariff.effective_to IS NULL OR local_tariff.effective_to>=${day})
    )))`;
}
