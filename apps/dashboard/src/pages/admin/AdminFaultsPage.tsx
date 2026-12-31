/**
 * "Cảnh báo sự cố" (Admin): every fault of the platform, read only. Same table as screen 21; acting
 * on a fault stays with the station's Operator. A row's number opens the fault page.
 */
import { FaultTable } from '../../features/alerts/FaultTable';
import { PageHeader } from '../../ui/PageHeader';

export function AdminFaultsPage() {
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Trạm & trụ' }, { label: 'Cảnh báo sự cố' }]}
        title="Cảnh báo sự cố"
        subtitle="Sự cố của mọi trạm; nhân viên vận hành của trạm là người xử lý"
      />
      <FaultTable scope="admin" />
    </>
  );
}
