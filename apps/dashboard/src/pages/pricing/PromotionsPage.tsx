/**
 * T210c "Bảng giá & khuyến mãi > Khuyến mãi" (Admin /admin/promotions, Operator
 * /operator/promotions): the company-wide promotions. Admin: create, edit, end early. Operator:
 * search, filter and read.
 */
import { Loader } from '@mantine/core';
import { useState } from 'react';
import { PromotionList } from '../../features/pricing/PromotionList';
import { usePricingScope, type PricingRole } from '../../features/pricing/usePricingScope';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';

export function PromotionsPage({ role }: { role: PricingRole }) {
  const scope = usePricingScope(role);
  const [note, setNote] = useState<Note>(null);
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Bảng giá & khuyến mãi' }, { label: 'Khuyến mãi' }]}
        title="Khuyến mãi"
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {scope.loading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : scope.missing ? (
        <Notice tone="warn">{scope.missing}</Notice>
      ) : (
        <PromotionList scope={scope} onNote={setNote} />
      )}
    </>
  );
}
