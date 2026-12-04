/**
 * "Phiên sạc" (Operator, T223): every session of the staff's site in one table, newest first, with
 * filters in the URL (see features/sessions/SessionList). Sessions waiting for a decision are
 * labelled and handled from their row; "Cần xử lý" (`needs_action=1`) keeps only those. This
 * replaced screen 23's separate queue page: old `?queue=` links and /operator/session-queue land
 * here with the matching filter.
 */
import { Navigate, useLocation, useSearchParams } from 'react-router';
import { SessionList } from '../../features/sessions/SessionList';
import { PageHeader } from '../../ui/PageHeader';

/** The list filtered like an old screen 23 queue (`review` or, by default, `unattributed`). */
export const sessionQueuePath = (queue: string | null) =>
  queue === 'review'
    ? '/operator/sessions?needs_action=1&status=review'
    : '/operator/sessions?needs_action=1&payment_mode=unattributed';

/** /operator/session-queue[?queue=…] (screen 23 before T223) → the filtered list. */
export function SessionQueueRedirect() {
  const { search } = useLocation();
  return <Navigate to={sessionQueuePath(new URLSearchParams(search).get('queue'))} replace />;
}

export function SessionsPage() {
  const [params] = useSearchParams();
  const queue = params.get('queue');
  if (queue) return <Navigate to={sessionQueuePath(queue)} replace />;
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Phiên sạc' }]}
        title="Phiên sạc"
        subtitle="Mọi phiên sạc ở trạm của bạn, mới nhất trước. Phiên cần xử lý được gắn nhãn và xử lý ngay trên dòng."
      />
      <SessionList scope="operator" />
    </>
  );
}
