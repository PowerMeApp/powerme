/**
 * T210c "Xuất PDF": a plain A4 sheet for one or more prices, mounted in `document.body` only while
 * the print dialog is open (`usePrintPdf`). The print CSS (`.tariff-print-sheet` in global.css)
 * hides the rest of the page, so the PDF holds just this: title, export time, and for each price its
 * code, scope, state, dates, creator and bands. A price given without bands (an upcoming one on the
 * board) prints as one line.
 */
import { createPortal } from 'react-dom';
import type { TariffPlan, TariffPlanDetail } from '@powerme/shared';
import { when } from '../../core/format/time';
import type { PrintJob } from '../../ui/print';
import {
  BAND,
  dayLabel,
  daysLabel,
  effectiveText,
  everyDay,
  personName,
  PLAN_STATE,
  planCode,
  planScope,
  priceRange,
  vnd,
} from './format';

export interface PrintItem {
  /** Section heading, e.g. "Giá đang áp dụng tại HCM-Q1 · Trạm Q1 (giá riêng)". */
  heading: string;
  plan: TariffPlan | TariffPlanDetail;
}

const hasBands = (p: TariffPlan | TariffPlanDetail): p is TariffPlanDetail => 'periods' in p;
/** T257: a "Thứ" column only when some band does not apply every day (API order kept). */
const weekly = (p: TariffPlanDetail) => p.periods.some((x) => !everyDay(x.days));

export function TariffPrintSheet({
  job,
  title,
  items,
}: {
  job: PrintJob;
  title: string;
  items: PrintItem[];
}) {
  return createPortal(
    <div className="tariff-print-sheet" data-testid="tariff-print-sheet">
      {/* A4 only while this sheet exists (the style element goes with it). */}
      <style>{'@media print { @page { size: A4 portrait; margin: 12mm 10mm; } }'}</style>
      <h1>PowerMe — {title}</h1>
      <p>
        Xuất lúc {job.at.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} (giờ Việt Nam)
      </p>
      {items.map(({ heading, plan }) => (
        <section key={`${heading}-${plan.id}`}>
          <h2>{heading}</h2>
          <dl>
            <dt>Mã</dt>
            <dd>{planCode(plan)}</dd>
            <dt>Phạm vi</dt>
            <dd>{planScope(plan)}</dd>
            <dt>Trạng thái</dt>
            <dd>{PLAN_STATE[plan.state][0]}</dd>
            <dt>Hiệu lực</dt>
            <dd>
              {plan.state === 'replaced'
                ? `từ ${dayLabel(plan.effective_from)} (không áp dụng)`
                : `${effectiveText(plan)} · từ 00:00 giờ Việt Nam`}
            </dd>
            <dt>Người tạo</dt>
            <dd>
              {personName(plan.created_by)} · {when(plan.created_at)}
            </dd>
            {!hasBands(plan) && (
              <>
                <dt>Giá</dt>
                <dd>{priceRange(plan)}</dd>
              </>
            )}
          </dl>
          {hasBands(plan) && (
            <table>
              <thead>
                <tr>
                  <th scope="col">Khung giờ</th>
                  {weekly(plan) && <th scope="col">Thứ</th>}
                  <th scope="col">Loại</th>
                  <th scope="col">Giá (₫/kWh)</th>
                </tr>
              </thead>
              <tbody>
                {plan.periods.map((p) => (
                  <tr
                    key={everyDay(p.days) ? p.time_start : `${p.time_start} ${daysLabel(p.days)}`}
                  >
                    <td>
                      {p.time_start} – {p.time_end}
                    </td>
                    {weekly(plan) && <td>{daysLabel(p.days)}</td>}
                    <td>{BAND[p.band][0]}</td>
                    <td>{vnd(p.price_per_kwh_vnd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ))}
    </div>,
    document.body,
  );
}
