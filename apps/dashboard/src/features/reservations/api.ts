import type {
  ReservationScope,
  ReservationQuery,
  ReservationCollection,
  ReservationCollectionQuery,
  ReservationCollections,
  ReservationPage,
  ReservationRow,
  ReservationDetail,
  ReservationNote,
  ReservationCancelResponse,
} from '@powerme/shared';
import { api } from '../../core/api/api';

export const BOOKING_PAGE_SIZE = 20;
export function reservationSearch(
  q: ReservationQuery | ReservationCollectionQuery,
  scope: ReservationScope,
  collection?: ReservationCollection,
) {
  const p = new URLSearchParams();
  const keys = collection
    ? [
        'type',
        ...(collection === 'actions' || collection === 'transactions' ? [] : ['status']),
        'date_from',
        'date_to',
      ]
    : [
        'status',
        ...(scope === 'admin' ? ['site_id'] : []),
        'driver_id',
        'driver_q',
        'date_from',
        'date_to',
        'sort',
        'order',
      ];
  for (const key of keys) {
    const value = (q as unknown as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) p.set(key, value.trim());
  }
  p.set('page', String(q.page ?? 1));
  p.set('page_size', String(q.page_size ?? BOOKING_PAGE_SIZE));
  return p.toString();
}
export type BookingSubject = { scope: ReservationScope; number: string; principal: string };
const tagged = api.enhanceEndpoints({ addTagTypes: ['Reservation'] });
export const reservationsApi = tagged.injectEndpoints({
  endpoints: (b) => ({
    reservations: b.query<
      ReservationPage<ReservationRow>,
      { scope: ReservationScope; principal: string; query: ReservationQuery }
    >({
      query: ({ scope, query }) => `${scope}/v1/reservations?${reservationSearch(query, scope)}`,
      providesTags: (_r, _e, a) => [{ type: 'Reservation', id: `${a.principal}:${a.scope}:list` }],
      keepUnusedDataFor: 0,
    }),
    reservation: b.query<ReservationDetail, BookingSubject>({
      query: ({ scope, number }) => `${scope}/v1/reservations/${encodeURIComponent(number)}`,
      providesTags: (_r, _e, a) => [
        { type: 'Reservation', id: `${a.principal}:${a.scope}:${a.number}` },
      ],
      keepUnusedDataFor: 0,
    }),
    reservationCollection: b.query<
      ReservationPage<ReservationCollections[ReservationCollection]>,
      BookingSubject & { collection: ReservationCollection; query: ReservationCollectionQuery }
    >({
      query: ({ scope, number, collection, query }) =>
        `${scope}/v1/reservations/${encodeURIComponent(number)}/${collection}?${reservationSearch(query, scope, collection)}`,
      providesTags: (_r, _e, a) => [
        { type: 'Reservation', id: `${a.principal}:${a.scope}:${a.number}` },
      ],
      keepUnusedDataFor: 0,
    }),
    reservationNote: b.mutation<
      ReservationNote,
      BookingSubject & { operational_note: string; note_version: number }
    >({
      query: ({ scope, number, operational_note, note_version }) => ({
        url: `${scope}/v1/reservations/${encodeURIComponent(number)}`,
        method: 'PATCH',
        body: { operational_note, note_version },
      }),
      invalidatesTags: (_r, _e, a) => [
        { type: 'Reservation', id: `${a.principal}:${a.scope}:${a.number}` },
      ],
    }),
    cancelReservation: b.mutation<
      ReservationCancelResponse,
      Omit<BookingSubject, 'scope'> & { reason: string; key: string }
    >({
      query: ({ number, reason, key }) => ({
        url: `operator/v1/reservations/${encodeURIComponent(number)}/cancel`,
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: { reason },
      }),
      invalidatesTags: (_r, _e, a) => [
        { type: 'Reservation', id: `${a.principal}:operator:${a.number}` },
        { type: 'Reservation', id: `${a.principal}:operator:list` },
      ],
    }),
  }),
});
export const {
  useReservationsQuery,
  useReservationQuery,
  useReservationCollectionQuery,
  useReservationNoteMutation,
  useCancelReservationMutation,
} = reservationsApi;
