/**
 * Filters above a list: a wrapping row of labelled Mantine inputs. `SearchInput` is a search box
 * (role searchbox) with the icon and the API's length cap; `SelectFilter` is a native select
 * (Mantine NativeSelect), so keyboard and screen-reader behaviour stay the browser's.
 * `DateRangeFilter` picks a range of days (Mantine DatePickerInput, Vietnamese calendar; pass the
 * value through `dayRange` of core/format/time for the API); `ClearFiltersButton` is "Xóa lọc".
 */
import { Button, Group, NativeSelect, TextInput } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { IconFilterOff, IconSearch } from '@tabler/icons-react';
import type { DayRange } from '../core/format/time';
import type { ReactNode } from 'react';
import { MAX_SEARCH } from '../core/search/search';

export function FilterBar({ children }: { children: ReactNode }) {
  return (
    <Group className="filters" gap="sm" align="flex-end" wrap="wrap">
      {children}
    </Group>
  );
}

export function SearchInput({
  label,
  value,
  onChange,
  placeholder,
  maxLength = MAX_SEARCH,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
  /** Shown under the field (T233b: a driver ID that is not a number). */
  error?: string | undefined;
}) {
  return (
    <TextInput
      className="search-field"
      type="search"
      label={label}
      value={value}
      maxLength={maxLength}
      placeholder={placeholder}
      error={error}
      leftSection={<IconSearch size={16} aria-hidden="true" />}
      onChange={(e) => onChange(e.currentTarget.value)}
    />
  );
}

export function SelectFilter<V extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: V;
  onChange: (value: V) => void;
  options: readonly (readonly [V, string])[];
  className?: string;
}) {
  return (
    <NativeSelect
      className={`select-field${className ? ` ${className}` : ''}`}
      label={label}
      value={value}
      onChange={(e) => onChange(e.currentTarget.value as V)}
      data={options.map(([v, l]) => ({ value: v, label: l }))}
    />
  );
}

export function DateRangeFilter({
  label = 'Khoảng ngày',
  value,
  onChange,
}: {
  label?: string;
  value: DayRange;
  onChange: (value: DayRange) => void;
}) {
  return (
    <DatePickerInput
      className="date-range-field"
      type="range"
      label={label}
      placeholder="Từ ngày – đến ngày"
      valueFormat="DD/MM/YYYY"
      allowSingleDateInRange
      clearable
      value={value}
      onChange={(v) => onChange([v[0] ?? null, v[1] ?? null])}
    />
  );
}

/** "Xóa lọc": shown with the filters, enabled while any filter is set. */
export function ClearFiltersButton({ active, onClear }: { active: boolean; onClear: () => void }) {
  return (
    <Button
      variant="subtle"
      color="slate"
      disabled={!active}
      leftSection={<IconFilterOff size={16} aria-hidden="true" />}
      onClick={onClear}
    >
      Xóa lọc
    </Button>
  );
}
