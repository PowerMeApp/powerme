/**
 * "Phiên sạc" (Admin, T151 → T223): every session of the platform, newest first, with filters in
 * the URL (see features/sessions/SessionList). A row opens the session page, where the Admin can
 * also give money back with "Sửa số tiền phiên".
 */
import { SessionList } from '../../features/sessions/SessionList';
import { PageHeader } from '../../ui/PageHeader';

export function AdminSessionsPage() {
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Phiên sạc' }]}
        title="Phiên sạc"
        subtitle="Mọi phiên sạc của nền tảng; mở một phiên để xem chi tiết hoặc sửa số tiền phiên"
      />
      <SessionList scope="admin" />
    </>
  );
}
