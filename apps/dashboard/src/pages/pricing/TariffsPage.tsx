/**
 * T210c "Bảng giá & khuyến mãi > Biểu giá" (Admin /admin/tariffs, Operator /operator/tariffs):
 * the board on top (Admin: which company default is in use; Operator: its site's price and the
 * company default it can fall back to) and the full-width price history.
 */
import { Loader } from '@mantine/core';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { TariffBoard } from '../../features/pricing/TariffBoard';
import { TariffPlanList } from '../../features/pricing/TariffPlanList';
import { usePricingScope, type PricingRole } from '../../features/pricing/usePricingScope';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { SearchSelect } from '../../ui/SearchSelect';

export function TariffsPage({ role }: { role: PricingRole }) {
  const scope = usePricingScope(role);
  const [note, setNote] = useState<Note>(null);
  const [, setParams] = useSearchParams();
  // T246: an Operator account with several stations picks the one whose prices it works on.
  const picker = scope.ownSites && scope.ownSites.length > 1 && scope.ownSite && (
    <SearchSelect
      label="Trạm"
      value={scope.ownSite.id}
      options={scope.ownSites.map((s) => ({ value: s.id, label: s.label }))}
      nothingFound="Không có trạm nào khớp"
      placeholder="Gõ mã hoặc tên trạm"
      onChange={(id) => {
        if (!id) return;
        setNote(null);
        setParams(
          (p) => {
            p.set('site', id);
            return p;
          },
          { replace: true },
        );
      }}
    />
  );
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
        {...(picker ? { actions: picker } : {})}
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
