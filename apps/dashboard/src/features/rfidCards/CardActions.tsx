/**
 * The valid actions of one card (T161 point 3), on the list row and on the card page. Khoá and Bỏ gắn
 * ask first; a plain unblock is sent at once.
 */
import { Button, Group } from '@mantine/core';
import { useState } from 'react';
import type { RfidCard, UserAccount } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import { useUpdateRfidCardMutation, type ApiError } from '../../core/api/api';
import type { Note } from '../../ui/Notice';
import { DriverPicker } from './DriverPicker';
import { cardActions, rfidError, unblockNeedsDriver, type CardAction } from './format';

const ACTION_LABEL: Record<CardAction, string> = {
  link: 'Gắn tài xế',
  unlink: 'Bỏ gắn',
  block: 'Khoá',
  unblock: 'Mở khoá',
};

/** Link, unlink, block or unblock one card (T161 point 3). */
function ActionDialog({
  action,
  card,
  onDone,
  onCancel,
  onStale,
}: {
  action: CardAction;
  card: RfidCard;
  onDone: (t: string) => void;
  onCancel: () => void;
  onStale: () => void;
}) {
  const [update, { isLoading }] = useUpdateRfidCardMutation();
  const [driver, setDriver] = useState<UserAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const needsDriver = action === 'link' || (action === 'unblock' && unblockNeedsDriver(card));
  const id = card.card_identifier;

  async function submit() {
    if (needsDriver && !driver) return setError('Chọn một tài xế');
    setError(null);
    const body =
      action === 'link'
        ? { driver_id: driver!.id }
        : action === 'unlink'
          ? { driver_id: null }
          : action === 'block'
            ? { status: 'blocked' as const }
            : { status: 'active' as const, ...(driver ? { driver_id: driver.id } : {}) };
    const res = await update({ id: card.id, ...body });
    if ('error' in res) {
      const status = (res.error as ApiError).status;
      if (status === 404 || status === 409) onStale();
      return setError(rfidError(res.error));
    }
    onDone(
      action === 'link'
        ? `Đã gắn thẻ ${id} cho ${driver!.full_name}`
        : action === 'unlink'
          ? `Đã bỏ gắn thẻ ${id}`
          : action === 'block'
            ? `Đã khoá thẻ ${id}`
            : `Đã mở khoá thẻ ${id}` + (driver ? ` và gắn cho ${driver.full_name}` : ''),
    );
  }

  return (
    <ConfirmDialog
      title={`${ACTION_LABEL[action]} thẻ ${id}`}
      confirmLabel={ACTION_LABEL[action]}
      danger={action === 'block'}
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      {action === 'unlink' && (
        <p>
          Thẻ không còn gắn với {card.driver?.full_name ?? 'tài xế'} và chuyển về "Chưa gắn tài xế".
          Lần quẹt sau tại trụ sẽ không được chấp nhận.
        </p>
      )}
      {action === 'block' && (
        <p>Thẻ bị chặn: lần quẹt sau tại trụ sẽ bị từ chối. Phiên đang chạy không bị dừng.</p>
      )}
      {action === 'unblock' && needsDriver && (
        <p>Thẻ chưa gắn tài xế: chọn tài xế để mở khoá thẻ.</p>
      )}
      {needsDriver && <DriverPicker value={driver} onChange={setDriver} />}
      <FieldError message={error ?? undefined} />
    </ConfirmDialog>
  );
}

export function CardActions({
  card,
  size = 'compact-sm',
  onNote,
  onStale,
}: {
  card: RfidCard;
  size?: 'compact-sm' | 'sm';
  onNote: (note: Note) => void;
  /** The card changed meanwhile: reload it. */
  onStale: () => void;
}) {
  const [dialog, setDialog] = useState<CardAction | null>(null);
  const [update, { isLoading }] = useUpdateRfidCardMutation();
  async function act(a: CardAction) {
    onNote(null);
    if (a !== 'unblock' || unblockNeedsDriver(card)) return setDialog(a);
    const res = await update({ id: card.id, status: 'active' });
    if (!('error' in res))
      return onNote({ tone: 'ok', text: `Đã mở khoá thẻ ${card.card_identifier}` });
    const st = (res.error as ApiError).status;
    if (st === 404 || st === 409) onStale();
    onNote({ tone: 'error', text: rfidError(res.error) });
  }
  return (
    <>
      <Group gap={6} wrap="nowrap">
        {cardActions(card).map((a) => (
          <Button
            key={a}
            type="button"
            size={size}
            disabled={isLoading}
            variant={a === 'block' || a === 'unlink' ? 'default' : 'light'}
            onClick={() => void act(a)}
          >
            {ACTION_LABEL[a]}
          </Button>
        ))}
      </Group>
      {dialog && (
        <ActionDialog
          key={card.id + dialog}
          action={dialog}
          card={card}
          onDone={(text) => {
            setDialog(null);
            onNote({ tone: 'ok', text });
          }}
          onCancel={() => setDialog(null)}
          onStale={onStale}
        />
      )}
    </>
  );
}
