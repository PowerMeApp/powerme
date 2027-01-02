/**
 * T257 inputs of one Pricing Lab simulation: sites (none ticked = every site), date range (30 days
 * by default, at most 90), voltage level, efficiency and VAT (empty = the rate in force, not sent).
 * Only props: the page owns the values and the run (Admin and Operator screens).
 */
import {
  Button,
  Checkbox,
  Group,
  NativeSelect,
  ScrollArea,
  SimpleGrid,
  TextInput,
} from '@mantine/core';
import { useState } from 'react';
import type { PricingLabVoltage } from '@powerme/shared';
import { FieldError } from '../../components/Field';
import { StatusBadge } from '../../ui/StatusBadge';
import { MAX_DAYS, MAX_SITES, VOLTAGE, type LabSimInput } from './model';

export interface LabSite {
  id: string;
  label: string;
  /** The site has its own price in force (a default price does not reach it). */
  ownPrice: boolean;
}

/** Hints go under the inputs, so the row's inputs line up whether a field has a hint or not. */
const BELOW: ('label' | 'input' | 'description' | 'error')[] = [
  'label',
  'input',
  'description',
  'error',
];

export function SimulationForm({
  value,
  onChange,
  sites,
  showDefaultOnly,
  onDefaultOnly,
  defaultOnlyBlocked = null,
  allSitesLabel = 'Mọi trạm',
  running,
  problem,
  onRun,
}: {
  value: LabSimInput;
  onChange: (v: LabSimInput) => void;
  sites: readonly LabSite[];
  /** Offer "Chỉ trạm dùng giá chung" (a default-price draft). */
  showDefaultOnly: boolean;
  onDefaultOnly: () => void;
  /** Why "Chỉ trạm dùng giá chung" cannot be used yet (sites or own prices not loaded), or null. */
  defaultOnlyBlocked?: string | null;
  /** What no site ticked means (an Operator account: only its assigned sites). */
  allSitesLabel?: string;
  running: boolean;
  /** Why the simulation cannot run yet (inputs), or null. */
  problem: string | null;
  onRun: () => void;
}) {
  const [filter, setFilter] = useState('');
  const set = (patch: Partial<LabSimInput>) => onChange({ ...value, ...patch });
  const shown = sites.filter((s) => s.label.toLowerCase().includes(filter.trim().toLowerCase()));
  const full = value.siteIds.length >= MAX_SITES;
  return (
    <div className="lab-sim-form">
      <fieldset className="lab-sites">
        <legend>Trạm</legend>
        <p className="small" aria-live="polite">
          {value.siteIds.length
            ? `Đang chọn ${value.siteIds.length} trạm`
            : `${allSitesLabel} (${sites.length} trạm) — không tích trạm nào là tính ${allSitesLabel.toLowerCase()}`}
        </p>
        <Group gap="xs" mb="xs">
          <TextInput
            aria-label="Lọc trạm"
            placeholder="Lọc theo mã hoặc tên trạm"
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
            size="xs"
          />
          <Button
            type="button"
            size="compact-sm"
            variant="default"
            disabled={!value.siteIds.length}
            onClick={() => set({ siteIds: [] })}
          >
            {allSitesLabel}
          </Button>
          {showDefaultOnly && (
            <Button
              type="button"
              size="compact-sm"
              variant="default"
              disabled={!!defaultOnlyBlocked}
              onClick={onDefaultOnly}
            >
              Chỉ trạm dùng giá chung
            </Button>
          )}
        </Group>
        {showDefaultOnly && defaultOnlyBlocked && (
          <p className="small muted">{defaultOnlyBlocked}</p>
        )}
        <ScrollArea.Autosize mah={200} type="auto">
          <Checkbox.Group
            aria-label="Chọn trạm để mô phỏng"
            value={value.siteIds}
            onChange={(ids) => set({ siteIds: ids })}
          >
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing={4}>
              {shown.map((s) => (
                <Checkbox
                  key={s.id}
                  value={s.id}
                  size="xs"
                  radius={4}
                  label={
                    <>
                      {s.label}
                      {s.ownPrice && showDefaultOnly && (
                        <>
                          {' '}
                          <StatusBadge tone="muted" size="xs">
                            Giá riêng
                          </StatusBadge>
                        </>
                      )}
                    </>
                  }
                  disabled={full && !value.siteIds.includes(s.id)}
                />
              ))}
            </SimpleGrid>
          </Checkbox.Group>
        </ScrollArea.Autosize>
        {full && <p className="muted small">Tối đa {MAX_SITES} trạm mỗi lần.</p>}
      </fieldset>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 5 }}>
        <TextInput
          type="date"
          label="Từ ngày"
          value={value.from}
          max={value.to || undefined}
          onChange={(e) => set({ from: e.currentTarget.value })}
        />
        <TextInput
          type="date"
          label="Đến ngày"
          description={`Tối đa ${MAX_DAYS} ngày, giờ Việt Nam`}
          inputWrapperOrder={BELOW}
          value={value.to}
          min={value.from || undefined}
          onChange={(e) => set({ to: e.currentTarget.value })}
        />
        <NativeSelect
          label="Cấp điện áp (giá EVN)"
          value={value.voltage}
          onChange={(e) => set({ voltage: e.currentTarget.value as PricingLabVoltage })}
          data={(Object.keys(VOLTAGE) as PricingLabVoltage[]).map((v) => ({
            value: v,
            label: VOLTAGE[v],
          }))}
        />
        <TextInput
          label="Hiệu suất sạc (%)"
          description="Số nguyên 50–100"
          inputWrapperOrder={BELOW}
          inputMode="numeric"
          value={value.efficiency}
          onChange={(e) => set({ efficiency: e.currentTarget.value })}
        />
        <NativeSelect
          label="VAT"
          value={value.vat}
          onChange={(e) => set({ vat: e.currentTarget.value as LabSimInput['vat'] })}
          data={[
            { value: '', label: 'Theo hiện hành' },
            { value: '0', label: '0%' },
            { value: '5', label: '5%' },
            { value: '8', label: '8%' },
            { value: '10', label: '10%' },
          ]}
        />
      </SimpleGrid>
      <FieldError message={problem ?? undefined} />
      <Group gap="sm" mt="sm">
        <Button type="button" onClick={onRun} loading={running} disabled={running}>
          Chạy mô phỏng
        </Button>
        {running && (
          <output className="muted small">Đang tính lại các phiên trong khoảng ngày…</output>
        )}
      </Group>
    </div>
  );
}
