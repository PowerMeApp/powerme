/**
 * "Thông tin" tile of a station page (T173), the same tile as the charge point page: code,
 * address, coordinates, and charge point counts, then the station on a Vietmap map (the "Tạo trạm"
 * map, only showing the pin). Shared by the admin and operator station pages.
 */
import { Card, Group, Title } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { vietmapTileKey } from '../../core/config/env';
import type { MapFailure } from '../chargePoints/ChargePointMap';

const SiteLocationPicker = lazy(() => import('./SiteLocationPicker'));

export interface SiteInfo {
  site_code: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
}

const dash = <span className="muted">—</span>;

/** The station's pin on the map, or why there is no map. */
function SiteMap({ site }: { site: SiteInfo }) {
  const tileKey = vietmapTileKey();
  const [failed, setFailed] = useState<MapFailure | null>(null);
  if (site.latitude === null || site.longitude === null)
    return (
      <p className="muted small" role="status">
        Trạm chưa có toạ độ nên chưa hiện trên bản đồ.
      </p>
    );
  if (!tileKey || failed)
    return (
      <p className="muted small" role="status">
        {!tileKey
          ? 'Chưa cấu hình khoá bản đồ Vietmap.'
          : 'Không tải được bản đồ Vietmap (khoá sai, hết hạn mức hoặc mất mạng).'}
      </p>
    );
  return (
    <Suspense fallback={<p className="muted small">Đang tải bản đồ…</p>}>
      <SiteLocationPicker
        tileKey={tileKey}
        value={{ latitude: site.latitude, longitude: site.longitude }}
        label={`Vị trí trạm ${site.site_code} trên bản đồ`}
        onError={setFailed}
      />
    </Suspense>
  );
}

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
      <SiteMap site={site} />
    </Card>
  );
}
