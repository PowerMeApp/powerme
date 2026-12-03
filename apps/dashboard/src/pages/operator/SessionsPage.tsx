/**
 * "Phiên sạc" (Operator, T223): every session of the staff's site, newest first, with filters in the
 * URL (see features/sessions/SessionList). The exception queues of screen 23 stay on their own page;
 * old links to `/operator/sessions?queue=…` are sent there.
 */
import { Button } from '@mantine/core';
import { Link, Navigate, useSearchParams } from 'react-router';
import { SessionList } from '../../features/sessions/SessionList';
import { PageHeader } from '../../ui/PageHeader';

export const SESSION_QUEUE_PATH = '/operator/session-queue';

export function SessionsPage() {
  const [params] = useSearchParams();
  const queue = params.get('queue');
  if (queue) return <Navigate to={`${SESSION_QUEUE_PATH}?queue=${queue}`} replace />;
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Phiên sạc' }]}
        title="Phiên sạc"
        subtitle="Mọi phiên sạc ở trạm của bạn, mới nhất trước"
        actions={
          <Button component={Link} to={SESSION_QUEUE_PATH} variant="default">
            Phiên cần xử lý
          </Button>
        }
      />
      <SessionList scope="operator" />
    </>
  );
}
