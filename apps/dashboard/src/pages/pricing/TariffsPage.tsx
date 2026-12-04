/**
 * T210c "Bảng giá & khuyến mãi > Biểu giá" (Admin /admin/tariffs, Operator /operator/tariffs):
 * the board on top (Admin: which company default is in use; Operator: its site's price and the
 * company default it can fall back to) and the full-width list of named plans.
 */
import { Loader } from '@mantine/core';
import { useState } from 'react';
import { TariffBoard } from '../../features/pricing/TariffBoard';
import { TariffPlanList } from '../../features/pricing/TariffPlanList';
import { usePricingScope, type PricingRole } from '../../features/pricing/usePricingScope';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';

export function TariffsPage({ role }: { role: PricingRole }) {
  const scope = usePricingScope(role);
  const [note, setNote] = useState<Note>(null);
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Bảng giá & khuyến mãi' }, { label: 'Biểu giá' }]}
        title="Biểu giá"
        subtitle={
          role === 'admin'
            ? 'Giá chung của công ty (theo giá điện chung) và giá riêng của từng trạm. Trạm không có giá riêng dùng giá chung.'
            : 'Giá riêng của trạm và giá chung của công ty. Trạm không có giá riêng dùng giá chung.'
        }
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {scope.loading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : scope.missing ? (
        <Notice tone="warn">{scope.missing}</Notice>
      ) : (
        <>
          <TariffBoard scope={scope} onNote={setNote} />
          <TariffPlanList scope={scope} onNote={setNote} />
        </>
      )}
    </>
  );
}
