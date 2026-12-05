/**
 * "Địa chỉ" of "Tạo trạm" / "Sửa trạm": free text with Vietmap address suggestions
 * (GET /admin/v1/places/autocomplete, 300 ms after typing stops, from 2 characters). Picking one
 * resolves it (GET /admin/v1/places/resolve) and fills the address and both coordinates; the map
 * pin follows. Same dropdown look as SearchSelect. When the search is unavailable (no key, quota,
 * network) the field stays a plain text input with a muted note.
 * `near` (the pin) ranks suggestions around it; LocationFields also fills the address from the pin
 * (GET /admin/v1/places/reverse) when the coordinates are typed or picked on the map.
 */
import { Autocomplete } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { useLazyResolvePlaceQuery, usePlaceSuggestionsQuery } from '../../core/api/api';
import { useDebounced } from '../../core/search/search';

export function AddressAutocomplete({
  label,
  value,
  error,
  maxLength,
  onChange,
  onResolved,
  near,
  note,
}: {
  label: string;
  value: string;
  error?: string | undefined;
  maxLength: number;
  onChange: (address: string) => void;
  /** A suggestion was picked and resolved to its coordinates (6 decimals). */
  onResolved: (place: { address: string; latitude: number; longitude: number }) => void;
  /** The pin, when set: suggestions near it come first. */
  near?: { latitude: number; longitude: number } | null;
  /** Muted line under the field (e.g. "Địa chỉ theo vị trí ghim trên bản đồ"). */
  note?: string | undefined;
}) {
  const [typed, setTyped] = useState(false);
  const q = useDebounced(value.trim(), 300);
  const search = usePlaceSuggestionsQuery(
    { q, ...(near ?? {}) },
    { skip: !typed || q.length < 2 || q.length > 120 },
  );
  const [resolve, resolving] = useLazyResolvePlaceQuery();
  const items = search.currentData?.items ?? [];
  const current = useRef({ value, near });
  current.current = { value, near };
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  // Autocomplete values are the shown text: one entry per distinct text.
  const byText = new Map(items.map((s) => [s.display, s]));
  const unavailable = !!search.error || !!resolving.error;
  const round = (n: number) => Math.round(n * 1e6) / 1e6;

  async function pick(text: string) {
    const s = byText.get(text);
    setTyped(false);
    if (!s) return;
    const attempt = ++request.current;
    const at = near;
    const r = await resolve(s.ref_id, true);
    if (
      r.data &&
      attempt === request.current &&
      current.current.value === text &&
      current.current.near?.latitude === at?.latitude &&
      current.current.near?.longitude === at?.longitude
    )
      onResolved({
        address: r.data.display || text,
        latitude: round(r.data.latitude),
        longitude: round(r.data.longitude),
      });
  }

  return (
    <div>
      <Autocomplete
        className="search-picker"
        label={label}
        value={value}
        onChange={(v) => {
          setTyped(true);
          onChange(v);
        }}
        onOptionSubmit={(v) => void pick(v)}
        data={[...byText.keys()]}
        filter={({ options }) => options}
        placeholder="Gõ địa chỉ để xem gợi ý, VD: 12 Võ Văn Ngân, Thủ Đức"
        maxLength={maxLength}
        limit={10}
        maxDropdownHeight={280}
        error={error}
        classNames={{
          error: 'form-error',
          dropdown: 'search-select-dropdown',
          option: 'search-select-option',
        }}
        comboboxProps={{ shadow: 'md', transitionProps: { duration: 0 } }}
        renderOption={({ option }) => {
          const s = byText.get(option.value);
          return (
            <div>
              <div className="search-select-label">{s?.name || option.value}</div>
              {s?.address && <div className="muted small">{s.address}</div>}
            </div>
          );
        }}
      />
      {resolving.isFetching && <p className="muted small">Đang lấy toạ độ…</p>}
      {note && !resolving.isFetching && <p className="muted small">{note}</p>}
      {unavailable && (
        <p className="muted small" role="status">
          Chưa gợi ý được địa chỉ (Vietmap không phản hồi). Nhập tay và chọn vị trí trên bản đồ.
        </p>
      )}
    </div>
  );
}
