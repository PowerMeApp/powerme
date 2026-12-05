import { Button, Group, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import {
  errorMessage,
  useAdminNetworkQuery,
  useAdminUserQuery,
  useAdminUsersQuery,
  useListAdminSitesQuery,
} from '../../core/api/api';
import { useDebounced } from '../../core/search/search';
import { SearchPicker } from '../../ui/SearchPicker';

type Option = { id: string; name: string; detail: string };
type Kind = 'driver' | 'site' | 'chargePoint';
const labels = { driver: 'Tài xế', site: 'Trạm', chargePoint: 'Trụ' };

/** Searches the server's scoped pages; driver labels stay masked by T236. */
export function AdminEntityFilter({
  kind,
  value,
  onChange,
}: {
  kind: Kind;
  value: string;
  onChange: (id: string) => void;
}) {
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Option | null>(null);
  const q = useDebounced(text.trim());
  const skip = !!value || [...q].length < (kind === 'driver' ? 2 : 1);
  const drivers = useAdminUsersQuery(
    { role: 'driver', q, page },
    { skip: skip || kind !== 'driver' },
  );
  const sites = useListAdminSitesQuery(
    { q, page, page_size: 10 },
    { skip: skip || kind !== 'site' },
  );
  const cps = useAdminNetworkQuery(
    { charge_point_q: q, page, pageSize: 10 },
    { skip: skip || kind !== 'chargePoint' },
  );
  const driver = useAdminUserQuery(value, {
    skip: kind !== 'driver' || !value || picked?.id === value,
  });
  useEffect(() => {
    if (!value) {
      setText('');
      setPage(1);
      setPicked(null);
    }
  }, [value]);
  const result = kind === 'driver' ? drivers : kind === 'site' ? sites : cps;
  const options: Option[] =
    kind === 'driver'
      ? (drivers.currentData?.items ?? []).map((d) => ({
          id: d.id,
          name: d.full_name,
          detail: `${d.email} · ${d.phone_number ?? '—'} · #${d.id}`,
        }))
      : kind === 'site'
        ? (sites.currentData?.items ?? []).map((s) => ({
            id: s.site_id,
            name: s.site_name,
            detail: `${s.site_code} · ${s.address ?? '—'}`,
          }))
        : (cps.currentData?.items ?? []).map((c) => ({
            id: c.id,
            name: c.display_code ?? c.serial_number,
            detail: `${c.serial_number} · ${c.site.site_name} · ${c.site.site_code}`,
          }));
  const selected =
    picked?.id === value
      ? picked
      : kind === 'driver' && driver.currentData
        ? {
            id: value,
            name: driver.currentData.full_name,
            detail: `${driver.currentData.email} · #${value}`,
          }
        : value
          ? { id: value, name: `${labels[kind]} đã chọn`, detail: `#${value}` }
          : null;
  const pending = text.trim() !== q || result.isFetching;
  const total = result.currentData?.total ?? 0;
  const pageSize = result.currentData?.page_size ?? 10;
  const pages = Math.min(10000, Math.max(1, Math.ceil(total / pageSize)));
  return (
    <div>
      <SearchPicker
        label={labels[kind]}
        value={selected}
        onChange={(item) => {
          setPicked(item);
          setText('');
          setPage(1);
          onChange(item?.id ?? '');
        }}
        query={text}
        onQuery={(next) => {
          setText(next);
          setPage(1);
        }}
        results={
          skip
            ? { items: undefined }
            : {
                items: pending ? undefined : options,
                loading: pending,
                error: result.error ? errorMessage(result.error) : undefined,
              }
        }
        itemKey={(item) => item.id}
        renderItem={(item) => (
          <>
            <b>{item.name}</b>
            <span className="muted small"> · {item.detail}</span>
          </>
        )}
        placeholder={
          kind === 'driver' ? 'Gõ ít nhất 2 chữ trong tên tài xế' : 'Gõ tên hoặc mã để tìm'
        }
        maxLength={kind === 'site' ? 48 : 100}
        emptyText="Không có kết quả khớp."
        resultsLabel={`Kết quả tìm ${labels[kind].toLowerCase()}`}
      />
      {!skip && !pending && !result.error && pages > 1 && (
        <Group gap="xs" mt="xs">
          <Button
            size="compact-sm"
            variant="default"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
            aria-label={`Trang trước ${labels[kind].toLowerCase()}`}
          >
            Trước
          </Button>
          <Text size="xs">
            {page} / {pages}
          </Text>
          <Button
            size="compact-sm"
            variant="default"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
            aria-label={`Trang sau ${labels[kind].toLowerCase()}`}
          >
            Sau
          </Button>
        </Group>
      )}
    </div>
  );
}
