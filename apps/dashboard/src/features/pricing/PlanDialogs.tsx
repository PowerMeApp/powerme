/**
 * T210c "Dùng giá chung cho trạm": the site's own price ends the day before a date (≥ tomorrow) and
 * the site is priced with the company default from then (billing's `tariffScope`). An own price
 * starting that very day is replaced; later own prices stay.
 */
import { Text } from '@mantine/core';
import { useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field } from '../../components/Field';
import { useUseDefaultTariffMutation } from '../../core/api/api';
import { Notice } from '../../ui/Notice';
import { dayLabel, localDate, pricingError } from './format';
import type { PricingScope } from './usePricingScope';

const op = (scope: PricingScope) => (scope.operatorId ? { operatorId: scope.operatorId } : {});

export function UseDefaultDialog({
  scope,
  siteId,
  siteLabel,
  onDone,
  onCancel,
}: {
  scope: PricingScope;
  siteId: string;
  siteLabel: string;
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const min = localDate(1);
  const [date, setDate] = useState(min);
  const [error, setError] = useState<string | null>(null);
  const [useDefault, { isLoading }] = useUseDefaultTariffMutation();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= min;
  return (
    <ConfirmDialog
      title={`Dùng giá chung cho ${siteLabel}?`}
      confirmLabel="Dùng giá chung"
      busy={isLoading}
      disabled={!valid}
      onCancel={onCancel}
      onConfirm={() =>
        void useDefault({ ...op(scope), siteId, effective_from: date }).then((res) => {
          if ('error' in res) return setError(pricingError(res.error));
          onDone(`${siteLabel} dùng giá chung từ 00:00 ngày ${dayLabel(date)}`);
        })
      }
    >
      <Field label="Dùng giá chung từ ngày" error={valid ? undefined : `Chọn từ ${dayLabel(min)}`}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            type="date"
            min={min}
            value={date}
            onChange={(e) => {
              setError(null);
              setDate(e.currentTarget.value);
            }}
          />
        )}
      </Field>
      <Text size="sm">
        Giá riêng đang dùng của trạm kết thúc vào ngày trước đó. Giá riêng bắt đầu đúng ngày đó (nếu
        có) bị thay; giá riêng bắt đầu sau đó vẫn áp dụng như đã đặt. Lịch sử biểu giá giữ nguyên.
      </Text>
      {error && <Notice tone="error">{error}</Notice>}
    </ConfirmDialog>
  );
}
