/**
 * "Thông tin" tile of a station page (T173), the same tile as the charge point page: code,
 * address, coordinates, VinFast-only, and charge point counts. Shared by the admin and operator
 * station pages.
 */
import { Card, Group, Title } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import type { ReactNode } from 'react';

export interface SiteInfo {
  site_code: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  vinfast_only: boolean;
}

const dash = <span className="muted">—</span>;

export function SiteInfoCard({
  site,
  extra = [],
}: {
  site: SiteInfo;
  /** More rows after the common ones, e.g. counts or models. */
  extra?: [string, ReactNode][];
}) {
  const rows: [string, ReactNode][] = [
    ['Mã trạm', site.site_code],
    ['Địa chỉ', site.address ?? dash],
    [
      'Toạ độ',
      site.latitude !== null && site.longitude !== null
        ? `${site.latitude}, ${site.longitude}`
        : dash,
    ],
    ['Phục vụ', site.vinfast_only ? 'Chỉ xe VinFast' : 'Mọi xe'],
    ...extra,
  ];
  return (
    <Card component="section" aria-label="Thông tin trạm sạc" className="tile">
      <Group gap="xs" className="tile-head">
        <IconInfoCircle size={18} aria-hidden="true" />
        <Title order={2} className="tile-title">
          Thông tin
        </Title>
      </Group>
      <dl className="info-list">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
