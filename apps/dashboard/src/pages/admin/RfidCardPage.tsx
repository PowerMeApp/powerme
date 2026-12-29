/**
 * One RFID card (`/admin/rfid-cards/:id`, Admin): its details, driver and actions, and the sessions
 * started with it. The identifier of a card linked to a driver comes masked from the CSMS (T236).
 */
import { Anchor, Loader } from '@mantine/core';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { useAdminRfidCardQuery, type ApiError } from '../../core/api/api';
import { when } from '../../core/format/time';
import { InfoList } from '../../features/payments/detail';
import { CardActions } from '../../features/rfidCards/CardActions';
import { KIND, rfidError, STATUS } from '../../features/rfidCards/format';
import { SessionList } from '../../features/sessions/SessionList';
import { DetailTabs } from '../../ui/DetailTabs';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';

const LIST = { label: 'Thẻ RFID', to: '/admin/rfid-cards' };

export function RfidCardPage() {
  const { id = '' } = useParams();
  const { currentData: card, error, isFetching, refetch } = useAdminRfidCardQuery(id);
  const [note, setNote] = useState<Note>(null);
  if (!card && isFetching) return <Loader size="sm" aria-label="Đang tải…" />;
  if (!card) {
    const missing = [400, 404].includes(Number((error as ApiError | undefined)?.status));
    return (
      <>
        <Breadcrumbs items={[LIST, { label: missing ? 'Không tìm thấy' : `#${id}` }]} />
        <Notice tone={missing ? 'warn' : 'error'} role="alert">
          {missing ? 'Không tìm thấy thẻ này.' : rfidError(error)}
        </Notice>
      </>
    );
  }
  const [label, tone] = STATUS[card.status];
  return (
    <>
      <PageHeader
        crumbs={[LIST, { label: card.card_identifier }]}
        title={`Thẻ ${card.card_identifier}`}
        badges={<StatusBadge tone={tone}>{label}</StatusBadge>}
        subtitle={KIND[card.card_kind]}
        actions={
          <CardActions card={card} size="sm" onNote={setNote} onStale={() => void refetch()} />
        }
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <DetailTabs
        label="Thông tin thẻ"
        tabs={[
          {
            value: 'info',
            label: 'Thông tin',
            content: (
              <InfoList
                rows={[
                  ['Mã thẻ', card.card_identifier],
                  ['Loại', KIND[card.card_kind]],
                  ['Trạng thái', label],
                  [
                    'Tài xế',
                    card.driver ? (
                      <Anchor component={Link} to={`/admin/customers/${card.driver.id}`}>
                        {card.driver.full_name ?? card.driver.email ?? `#${card.driver.id}`}
                      </Anchor>
                    ) : (
                      '—'
                    ),
                  ],
                  ['Ngày đăng ký', when(card.issued_at)],
                  ['Cập nhật', when(card.updated_at)],
                ]}
              />
            ),
          },
          {
            value: 'sessions',
            label: 'Phiên sạc',
            content: <SessionList scope="admin" fixed={{ rfid_card_id: card.id }} />,
          },
        ]}
      />
    </>
  );
}
