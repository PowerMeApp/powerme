/**
 * Choose a driver for an RFID card (T161 point 2): search active drivers by name, email or phone
 * (GET /api/admin/v1/users, at least 2 characters, 300 ms after the last keystroke).
 */
import { useEffect, useState } from 'react';
import type { UserAccount } from '@powerme/shared';
import { useDriverSearchQuery } from '../../core/api/api';
import { SearchPicker } from '../../ui/SearchPicker';
import { rfidError } from './format';

export const DRIVER_SEARCH_DELAY_MS = 300;

export function DriverPicker({
  value,
  onChange,
  label = 'Tài xế',
}: {
  value: UserAccount | null;
  onChange: (driver: UserAccount | null) => void;
  label?: string;
}) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), DRIVER_SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [text]);
  const skip = value !== null || [...q].length < 2;
  const { data, error, isFetching } = useDriverSearchQuery(q, { skip });
  return (
    <SearchPicker
      label={label}
      value={value}
      onChange={onChange}
      query={text}
      onQuery={setText}
      results={
        skip
          ? { items: undefined }
          : {
              items: isFetching ? undefined : data?.items,
              loading: isFetching || !data,
              error: error ? rfidError(error) : undefined,
            }
      }
      itemKey={(d) => d.id}
      renderItem={(d) => (
        <>
          <b>{d.full_name}</b>
          <span className="muted small">
            {' '}
            · {d.email}
            {d.phone_number && ` · ${d.phone_number}`}
          </span>
        </>
      )}
      placeholder="Email / SĐT / biển số / UID đầy đủ, hoặc một phần họ tên"
      emptyText="Không có tài xế đang hoạt động nào khớp."
      resultsLabel="Kết quả tìm tài xế"
    />
  );
}
