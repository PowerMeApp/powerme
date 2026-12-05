/**
 * Admin "Trụ sạc" (nhóm "Trạm & trụ"): one page for every charge point of the platform, two tabs in
 * `?view=` (DetailTabs): "Sổ đăng ký" (screen 29, DeviceRegistryView, the default) and "Giám sát"
 * (screen 31, NetworkMonitorView, live status polled while the tab is open). The old
 * /admin/network opens the "Giám sát" tab. "Đăng ký trụ" shows only on the registry tab.
 */
import { Button } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { DetailTabs } from '../../ui/DetailTabs';
import { PageHeader } from '../../ui/PageHeader';
import { DeviceRegistryView } from './DeviceRegistryPage';
import { NetworkMonitorView } from './NetworkMonitorPage';

export function AdminChargePointsPage() {
  const [params] = useSearchParams();
  const monitor = params.get('view') === 'monitor';
  const [registering, setRegistering] = useState(false);
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Trạm & trụ' }, { label: 'Trụ sạc' }]}
        title="Trụ sạc"
        actions={
          monitor ? undefined : (
            <Button
              leftSection={<IconPlus size={16} aria-hidden="true" />}
              onClick={() => setRegistering(true)}
            >
              Đăng ký trụ
            </Button>
          )
        }
      />
      <DetailTabs
        label="Xem trụ sạc"
        param="view"
        tabs={[
          {
            value: 'registry',
            label: 'Sổ đăng ký',
            content: (
              <DeviceRegistryView registering={registering} onRegisteringChange={setRegistering} />
            ),
          },
          { value: 'monitor', label: 'Giám sát', content: <NetworkMonitorView /> },
        ]}
      />
    </>
  );
}
