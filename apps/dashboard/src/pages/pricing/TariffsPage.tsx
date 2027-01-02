/**
 * T210c "Bảng giá & khuyến mãi > Biểu giá" (Admin /admin/tariffs, Operator /operator/tariffs):
 * the board on top (Admin: which company default is in use; Operator: its site's price and the
 * company default it can fall back to) and the full-width price history.
 * T257: an Operator may arrive from Pricing Lab ("Dùng giá này") with bands in the history state.
 * They are read once and the state is cleared, so a reload or Back does not open the form again.
 */
import { Loader } from '@mantine/core';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { readHandoff } from '../../features/pricing/labHandoff';
import { TariffBoard } from '../../features/pricing/TariffBoard';
import { TariffPlanList } from '../../features/pricing/TariffPlanList';
import { usePricingScope, type PricingRole } from '../../features/pricing/usePricingScope';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';

export function TariffsPage({ role }: { role: PricingRole }) {
  const scope = usePricingScope(role);
  const [note, setNote] = useState<Note>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const [labPrices] = useState(() => (role === 'operator' ? readHandoff(location.state) : null));
  useEffect(() => {
    if (location.state === null) return;
    const { pathname, search, hash } = location;
    void navigate({ pathname, search, hash }, { replace: true, state: null });
  }, [location, navigate]);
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
          <TariffPlanList scope={scope} onNote={setNote} labPrices={labPrices} />
        </>
      )}
    </>
  );
}
