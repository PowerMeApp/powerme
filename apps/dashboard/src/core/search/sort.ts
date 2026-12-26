/** Column sorting done by the CSMS (`?sort=<column>&order=asc|desc`); see ui/sort.tsx. */
export type SortOrder = 'asc' | 'desc';
export interface Sort {
  sort: string;
  order: SortOrder;
}

/** Appends `sort` / `order` to a URL that already has a `?`. */
export const sortQuery = (sort: Sort | undefined) =>
  sort ? `&sort=${encodeURIComponent(sort.sort)}&order=${sort.order}` : '';
