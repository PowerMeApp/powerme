export const TARIFF_TODAY = `(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

/** Dòng `alias` của `tariff_periods` còn hiệu lực ngày `day`. */
const inForce = (alias: string, day: string) =>
  `${alias}.effective_from<=${day} AND (${alias}.effective_to IS NULL OR ${alias}.effective_to>=${day})`;

/**
 * Điều kiện chọn dòng giá `t` (`tariff_periods`) áp cho trạm `site` ngày `day` (hai biểu thức SQL).
 * Mọi chỗ tính tiền và hiện giá đi qua đây (T253, BR-P66, ADR-0029):
 * - phạm vi: giá riêng của trạm → giá khu vực của trạm → giá chung. Hai bước lùi chỉ xét
 *   hiệu lực, không xét thứ: trạm có giá riêng thì dùng giá riêng cả tuần (mỗi phiên bản phủ đủ 7 thứ);
 * - thứ: chỉ dòng có thứ của `day` (ISO 1 = thứ Hai … 7 = Chủ nhật; ngày lễ theo thứ của nó).
 * `site` NULL vẫn ra giá chung.
 */
export function tariffScope(site: string, day = TARIFF_TODAY): string {
  const region = `(SELECT scope_site.region_id FROM sites scope_site WHERE scope_site.id=${site})`;
  return `${inForce('t', day)} AND extract(isodow FROM (${day}))::smallint = ANY(t.days)
    AND (t.site_id=${site} OR (t.site_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM tariff_periods local_tariff
      WHERE local_tariff.operator_id=t.operator_id AND local_tariff.site_id=${site}
        AND ${inForce('local_tariff', day)}
    ) AND (t.region_id=${region} OR (t.region_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM tariff_periods region_tariff
      WHERE region_tariff.operator_id=t.operator_id AND region_tariff.region_id=${region}
        AND ${inForce('region_tariff', day)}
    )))))`;
}
