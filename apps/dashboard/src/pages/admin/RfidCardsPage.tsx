/**
 * Screen 30 — RFID Cards (T161, UC-ADM-04, BR-P15; Platform Administration, admin only). On the
 * card registry of T146 (contract §3.8a):
 *   - list with status / type filters, a card-identifier search (the API's `q` is a prefix of the
 *     card identifier) and paging;
 *   - "Đăng ký thẻ": card identifier (1–20 characters), type, optional driver for Online cards;
 *   - per row only the valid actions (format.ts `cardActions`); Khoá and Bỏ gắn ask first; no
 *     delete and no type change. Unblocking an Online card that has no driver asks for one
 *     (sent together, as the API requires).
 * Each change refreshes the list and the card counts of screen 27 (tags RfidCard, AdminSummary).
 */
import { Anchor, Button, Loader, NativeSelect, Table, TextInput } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { UserAccount, RfidCard, RfidCardKind, RfidCardStatus } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import {
  RFID_PAGE_SIZE,
  useAdminRfidCardsQuery,
  useCreateRfidCardMutation,
} from '../../core/api/api';
import { CardActions } from '../../features/rfidCards/CardActions';
import { DriverPicker } from '../../features/rfidCards/DriverPicker';
import { KIND, MAX_CARD_ID, rfidError, STATUS, validCardId } from '../../features/rfidCards/format';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput, SelectFilter } from '../../ui/FilterBar';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import { SortTh, useSort } from '../../ui/sort';
import { StatusBadge } from '../../ui/StatusBadge';

/** Columns the API can sort by; never the card id or driver (T236). */
const SORT_COLUMNS = ['card_kind', 'status', 'issued_at'];

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

/** Register form (T161 point 2). */
function RegisterDialog({
  onDone,
  onCancel,
}: {
  onDone: (t: string) => void;
  onCancel: () => void;
}) {
  const [create, { isLoading }] = useCreateRfidCardMutation();
  const [cardId, setCardId] = useState('');
  const [kind, setKind] = useState<RfidCardKind>('online');
  const [driver, setDriver] = useState<UserAccount | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!validCardId(cardId)) return setError(`Nhập mã thẻ, tối đa ${MAX_CARD_ID} ký tự`);
    setError(null);
    const identifier = cardId.trim();
    const res = await create({
      card_identifier: identifier,
      card_kind: kind,
      ...(kind === 'online' && driver ? { driver_id: driver.id } : {}),
    });
    if ('error' in res) return setError(rfidError(res.error));
    onDone(
      `Đã đăng ký thẻ ${identifier}` +
        (kind === 'online' && driver ? ` và gắn cho ${driver.full_name}` : ''),
    );
  }

  return (
    <ConfirmDialog
      title="Đăng ký thẻ RFID"
      confirmLabel="Đăng ký"
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      <TextInput
        label="Mã thẻ"
        value={cardId}
        maxLength={MAX_CARD_ID + 10}
        placeholder="Mã in trên thẻ"
        onChange={(e) => setCardId(e.currentTarget.value)}
      />
      <NativeSelect
        label="Loại"
        value={kind}
        onChange={(e) => setKind(e.currentTarget.value as RfidCardKind)}
        data={(Object.keys(KIND) as RfidCardKind[]).map((k) => ({ value: k, label: KIND[k] }))}
      />
      {kind === 'online' ? (
        <DriverPicker value={driver} onChange={setDriver} label="Tài xế (tuỳ chọn)" />
      ) : (
        <p className="muted small">Thẻ sạc miễn phí không gắn tài xế và dùng được ngay.</p>
      )}
      <FieldError message={error ?? undefined} />
    </ConfirmDialog>
  );
}

function CardRow({
  card,
  onNote,
  onStale,
}: {
  card: RfidCard;
  onNote: (note: Note) => void;
  onStale: () => void;
}) {
  const [label, tone] = STATUS[card.status];
  return (
    <Table.Tr
      aria-label={`Thẻ ${card.card_identifier}`}
      data-tone={card.status === 'blocked' ? 'major' : undefined}
    >
      <Table.Td>
        <Link className="cell-title" to={`/admin/rfid-cards/${card.id}`}>
          {card.card_identifier}
        </Link>
      </Table.Td>
      <Table.Td>{KIND[card.card_kind]}</Table.Td>
      <Table.Td>
        <StatusBadge tone={tone}>{label}</StatusBadge>
      </Table.Td>
      <Table.Td>
        {card.driver ? (
          <>
            <Anchor component={Link} to={`/admin/customers/${card.driver.id}`}>
              {card.driver.full_name}
            </Anchor>
            <div className="muted small">{card.driver.email}</div>
          </>
        ) : (
          <span className="muted">—</span>
        )}
      </Table.Td>
      <Table.Td className="nowrap">{day(card.issued_at)}</Table.Td>
      <Table.Td>
        <CardActions card={card} onNote={onNote} onStale={onStale} />
      </Table.Td>
    </Table.Tr>
  );
}

export function RfidCardsPage() {
  const [status, setStatus] = useState<RfidCardStatus | ''>('');
  const [kind, setKind] = useState<RfidCardKind | ''>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [registering, setRegistering] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const sort = useSort(SORT_COLUMNS, () => setPage(1));
  const { data, error, isLoading, refetch } = useAdminRfidCardsQuery({
    page,
    ...(sort.value ? { sort: sort.value } : {}),
    ...(status ? { status } : {}),
    ...(kind ? { card_kind: kind } : {}),
    ...(search.trim() ? { q: search } : {}),
  });
  const total = data?.total ?? 0;
  const pages = pageCount(total, RFID_PAGE_SIZE);
  if (data && page > pages) setPage(pages);
  const filtered = !!(status || kind || search.trim());
  const done = (text: string) => {
    setRegistering(false);
    setNote({ tone: 'ok', text });
  };
  const first = ((data?.page ?? 1) - 1) * (data?.page_size ?? RFID_PAGE_SIZE) + 1;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Thẻ RFID' }]}
        title="Thẻ RFID"
        actions={
          <Button
            leftSection={<IconPlus size={16} aria-hidden="true" />}
            onClick={() => {
              setNote(null);
              setRegistering(true);
            }}
          >
            Đăng ký thẻ
          </Button>
        }
      />
      <FilterBar>
        <SearchInput
          label="Tìm thẻ"
          value={search}
          maxLength={MAX_CARD_ID}
          placeholder="UID thẻ đầy đủ (phân biệt hoa thường)"
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={[
            ['', 'Tất cả'],
            ...(Object.keys(STATUS) as RfidCardStatus[]).map((k) => [k, STATUS[k][0]] as const),
          ]}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Loại"
          value={kind}
          options={[
            ['', 'Tất cả'],
            ...(Object.keys(KIND) as RfidCardKind[]).map((k) => [k, KIND[k]] as const),
          ]}
          onChange={(v) => {
            setKind(v);
            setPage(1);
          }}
        />
      </FilterBar>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{rfidError(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {filtered ? 'Không có thẻ nào khớp bộ lọc.' : 'Chưa có thẻ RFID nào được đăng ký.'}
        </EmptyState>
      ) : (
        <DataTable
          minWidth={860}
          footer={
            <Pager
              first={first}
              last={first + data.items.length - 1}
              total={total}
              page={page}
              pages={pages}
              onPage={setPage}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Mã thẻ</Table.Th>
              <SortTh by={sort} column="card_kind">
                Loại
              </SortTh>
              <SortTh by={sort} column="status">
                Trạng thái
              </SortTh>
              <Table.Th scope="col">Tài xế</Table.Th>
              <SortTh by={sort} column="issued_at" first="desc">
                Ngày đăng ký
              </SortTh>
              <Table.Th scope="col">Thao tác</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((card) => (
              <CardRow key={card.id} card={card} onNote={setNote} onStale={() => void refetch()} />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {registering && <RegisterDialog onDone={done} onCancel={() => setRegistering(false)} />}
    </>
  );
}
