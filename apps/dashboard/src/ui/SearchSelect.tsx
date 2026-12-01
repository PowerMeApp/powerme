/**
 * Searchable dropdown for picking one item of a loaded list (T173: model and station of "Đăng ký
 * trụ"). Mantine `Select` (searchable, clearable): type to filter, arrow keys + Enter or a click
 * to choose, the floating list follows the dark theme. Matching ignores accents and case like the
 * rest of the dashboard (`matchesSearch`), over the label and each option's extra search words.
 * Each option shows its label in bold with a muted detail line.
 */
import { Select, type ComboboxItem } from '@mantine/core';
import { matchesSearch } from '../core/search/search';

export interface SearchOption {
  value: string;
  label: string;
  /** Muted second line in the list (e.g. "120 kW · 2 súng CCS2"). */
  detail?: string;
  /** More text the search matches (vendor, address…). */
  search?: (string | null | undefined)[];
}

export function SearchSelect({
  label,
  value,
  onChange,
  options,
  placeholder,
  nothingFound,
  error,
  loading,
  description,
}: {
  label: string;
  /** '' = nothing chosen. */
  value: string;
  onChange: (value: string) => void;
  options: readonly SearchOption[];
  placeholder?: string;
  nothingFound: string;
  error?: string | undefined;
  loading?: boolean;
  /** Muted line under the label, e.g. the chosen model's specs. */
  description?: string | undefined;
}) {
  const byValue = new Map(options.map((o) => [o.value, o]));
  return (
    <Select
      className="search-picker"
      label={label}
      description={description}
      placeholder={loading ? 'Đang tải…' : placeholder}
      data={options.map(({ value: v, label: l }) => ({ value: v, label: l }))}
      value={value || null}
      onChange={(v) => onChange(v ?? '')}
      searchable
      clearable
      nothingFoundMessage={nothingFound}
      maxDropdownHeight={280}
      limit={50}
      error={error}
      classNames={{
        error: 'form-error',
        dropdown: 'search-select-dropdown',
        option: 'search-select-option',
      }}
      comboboxProps={{ shadow: 'md', transitionProps: { duration: 0 } }}
      filter={({ options: items, search }) =>
        (items as ComboboxItem[]).filter((o) => {
          const opt = byValue.get(o.value);
          return matchesSearch(search, [o.label, opt?.detail, ...(opt?.search ?? [])]);
        })
      }
      renderOption={({ option }) => {
        const opt = byValue.get(option.value);
        return (
          <div>
            <div className="search-select-label">{option.label}</div>
            {opt?.detail && <div className="muted small">{opt.detail}</div>}
          </div>
        );
      }}
    />
  );
}
