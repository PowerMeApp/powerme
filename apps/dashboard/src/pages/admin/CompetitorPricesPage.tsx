/**
 * T257 "Giá đối thủ" (Admin, UI-47): the competitor price references Pricing Lab compares with,
 * read-only (adding or editing them is not in this screen). Filters by country and kind, in the
 * browser (the list is short).
 */
import { Group, Loader, NativeSelect } from '@mantine/core';
import type { CompetitorPrice } from '@powerme/shared';
import { useState } from 'react';
import { useCompetitorPricesQuery } from '../../core/api/api';
import { CompetitorTable, ITEM } from '../../features/pricing-lab/CompetitorTable';
import { dayLabel, pricingError } from '../../features/pricing/format';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';

export function CompetitorPricesPage() {
  const { data, error } = useCompetitorPricesQuery();
  const [country, setCountry] = useState('');
  const [item, setItem] = useState('');
  const crumbs = [{ label: 'Bảng giá & khuyến mãi' }, { label: 'Giá đối thủ' }];
  const items = data?.items ?? [];
  const countries = [...new Set(items.map((c) => c.country))].sort();
  const shown = items.filter(
    (c) => (!country || c.country === country) && (!item || c.item === item),
  );
  return (
    <>
      <PageHeader
        crumbs={crumbs}
        title="Giá đối thủ"
        subtitle={
          data
            ? `Giá tham chiếu Pricing Lab dùng để so sánh, tính đến ${dayLabel(data.as_of)}. Chỉ xem.`
            : 'Giá tham chiếu Pricing Lab dùng để so sánh. Chỉ xem.'
        }
      />
      {error ? (
        <Notice tone="error">{pricingError(error)}</Notice>
      ) : !data ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : (
        <>
          <Group gap="sm" mb="sm" align="end">
            <NativeSelect
              label="Nước"
              value={country}
              onChange={(e) => setCountry(e.currentTarget.value)}
              data={[{ value: '', label: 'Tất cả' }, ...countries]}
            />
            <NativeSelect
              label="Loại giá"
              value={item}
              onChange={(e) => setItem(e.currentTarget.value)}
              data={[
                { value: '', label: 'Tất cả' },
                ...(Object.keys(ITEM) as CompetitorPrice['item'][]).map((k) => ({
                  value: k,
                  label: ITEM[k],
                })),
              ]}
            />
          </Group>
          <p className="muted small">
            {shown.length} / {items.length} giá. Pricing Lab chỉ so với giá điện tại Việt Nam, độ
            tin cậy không thấp, chưa cũ, không phải gói trả trước. Giá nước ngoài chỉ để tham khảo.
            Nhãn "Cũ": kiểm lần cuối quá 90 ngày.
          </p>
          <CompetitorTable items={shown} />
        </>
      )}
    </>
  );
}
