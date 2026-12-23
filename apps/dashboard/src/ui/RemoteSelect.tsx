/**
 * Dropdown over a long list kept on the server: the caller sends the typed text to the API
 * (`onQuery`) and passes one page of matches back, so nothing is silently cut off at the first page
 * (use `SearchSelect` when the whole list is already loaded). The chosen item stays listed even when
 * it is not in the current page. When more items match than are shown, the list says so.
 */
import { Select, type ComboboxItem } from '@mantine/core';

export interface RemoteOption {
  value: string;
  label: string;
  /** Muted second line in the list. */
  detail?: string;
}

const MORE = '__more';

export function RemoteSelect({
  label,
  selected,
  onChange,
  options,
  total,
  query,
  onQuery,
  onOpen,
  loading,
  error,
  placeholder = 'Tất cả',
  maxLength = 100,
}: {
  label: string;
  /** The chosen item with its label, or null. */
  selected: RemoteOption | null;
  onChange: (option: RemoteOption | null) => void;
  /** Matches of the current query; undefined while they load. */
  options: readonly RemoteOption[] | undefined;
  /** How many items match on the server. */
  total: number;
  query: string;
  onQuery: (text: string) => void;
  /** First opening: the caller starts loading. */
  onOpen: () => void;
  loading: boolean;
  error?: string | undefined;
  placeholder?: string;
  maxLength?: number;
}) {
  const matches = options ?? [];
  const extra = selected && !matches.some((o) => o.value === selected.value) ? [selected] : [];
  const all = [...extra, ...matches];
  const byValue = new Map(all.map((o) => [o.value, o]));
  const more = total - matches.length;
  return (
    <Select
      className="select-field"
      label={label}
      placeholder={placeholder}
      data={[
        ...all.map(({ value, label: l }) => ({ value, label: l })),
        ...(more > 0 && options
          ? [{ value: MORE, label: `Còn ${more} kết quả, gõ thêm để tìm`, disabled: true }]
          : []),
      ]}
      value={selected?.value ?? null}
      onChange={(v) => onChange(v ? (byValue.get(v) ?? null) : null)}
      // Mantine also reports the chosen item's label as search text: that is not a query.
      onSearchChange={(text) => onQuery(text === selected?.label ? '' : text)}
      onDropdownOpen={onOpen}
      searchable
      clearable
      maxLength={maxLength}
      maxDropdownHeight={280}
      error={error}
      nothingFoundMessage={loading ? 'Đang tìm…' : 'Không có kết quả khớp.'}
      classNames={{
        error: 'form-error',
        dropdown: 'search-select-dropdown',
        option: 'search-select-option',
      }}
      comboboxProps={{ shadow: 'md', transitionProps: { duration: 0 } }}
      // The server matched already; only hide the kept choice while searching for another one.
      filter={({ options: items }) =>
        (items as ComboboxItem[]).filter((o) => !query || !extra.some((x) => x.value === o.value))
      }
      renderOption={({ option }) => {
        const detail = byValue.get(option.value)?.detail;
        return (
          <div>
            <div className={option.value === MORE ? 'muted small' : 'search-select-label'}>
              {option.label}
            </div>
            {detail && <div className="muted small">{detail}</div>}
          </div>
        );
      }}
    />
  );
}
