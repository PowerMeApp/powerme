/**
 * T257 "Công bố" confirmation (Admin): scope, start day (editable; the default price from today,
 * a site's from tomorrow, Vietnam time), which price of the same scope and day it replaces, the
 * expected gross margin against the actual one with the scope warnings right next to it, and that
 * a published price cannot be edited. A negative margin is warned about; publishing stays allowed.
 * With no session priced in the range there is no margin to show, only a line saying so.
 */
import { Text } from '@mantine/core';
import type { PricingLabTotals, TariffPlan } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import { Notice } from '../../ui/Notice';
import { dayLabel, planCode } from '../pricing/format';
import { Money } from './LabResults';

export function PublishDialog({
  scopeText,
  date,
  onDate,
  min,
  dateError,
  error,
  replaced,
  totals,
  sessionsPriced,
  warnings,
  notes = [],
  busy,
  onConfirm,
  onCancel,
}: {
  scopeText: string;
  date: string;
  onDate: (d: string) => void;
  /** Earliest start day (YYYY-MM-DD, Vietnam). */
  min: string;
  dateError?: string | undefined;
  error?: string | undefined;
  replaced: TariffPlan | undefined;
  totals: PricingLabTotals;
  /** `sessions_priced` of the result: 0 means there is no margin to estimate. */
  sessionsPriced: number;
  /** Scope problems of the simulation (shown by the margin). */
  warnings: readonly string[];
  /** Plain remarks on the simulated sites (e.g. sites with no session in the range). */
  notes?: readonly string[];
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const loss = sessionsPriced > 0 && totals.draft.gross_margin_vnd < 0;
  return (
    <ConfirmDialog
      title="Công bố giá mới?"
      confirmLabel="Công bố"
      busy={busy}
      size={560}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <Text size="sm">
        Phạm vi: <b>{scopeText}</b>
      </Text>
      <Field
        label="Áp dụng từ ngày"
        error={dateError}
        hint={`Từ 00:00 giờ Việt Nam, sớm nhất ${dayLabel(min)}.`}
      >
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            type="date"
            min={min}
            value={date}
            onChange={(e) => onDate(e.currentTarget.value)}
          />
        )}
      </Field>
      {replaced && (
        <Notice tone="warn" role="note">
          {planCode(replaced)} cũng bắt đầu ngày {dayLabel(date)} và sẽ bị thay bằng giá này.
        </Notice>
      )}
      <div className="lab-publish-margin" aria-label="Lãi gộp dự kiến">
        {sessionsPriced > 0 ? (
          <Text size="sm">
            Lãi gộp dự kiến: <Money value={totals.draft.gross_margin_vnd} /> (thực tế{' '}
            <Money value={totals.actual.gross_margin_vnd} />) trên {totals.sessions} phiên đã tính.
          </Text>
        ) : (
          <Text size="sm">Chưa có phiên nào để ước tính lãi gộp trong khoảng này.</Text>
        )}
        {notes.map((n) => (
          <Text key={n} size="sm" c="dimmed">
            {n}
          </Text>
        ))}
        {warnings.map((w) => (
          <Notice key={w} tone="warn" role="note">
            {w}
          </Notice>
        ))}
        {loss && (
          <Notice tone="warn" role="note">
            Theo mô phỏng, giá này lỗ so với tiền điện EVN. Vẫn có thể công bố.
          </Notice>
        )}
      </div>
      <Text size="sm">Công bố xong, giá này không sửa hay xoá được. Phí chiếm chỗ giữ nguyên.</Text>
      <FieldError message={error} />
    </ConfirmDialog>
  );
}
