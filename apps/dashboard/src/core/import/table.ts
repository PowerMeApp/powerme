/**
 * T173 catalog import: turn what the admin gives us into a grid of text cells, one array per line.
 * Pasted text from Excel / Google Sheets is tab-separated; a .csv file is comma- or semicolon-
 * separated (Excel in Vietnamese locale writes ";"). Quotes follow RFC 4180 ("" = one quote).
 */

/** The separator of the first non-empty line: tab, then ";", then ",". */
export function sniffSeparator(text: string): string {
  const first = text.split(/\r?\n/).find((l) => l.trim()) ?? '';
  if (first.includes('\t')) return '\t';
  return (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
}

/** Delimited text → rows of trimmed cells; blank lines dropped. */
export function parseDelimited(text: string, sep = sniffSeparator(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((c) => c !== ''));
}

/** Header row + data rows → one object per data row keyed by lower-case header. */
export function toRecords(grid: string[][]): {
  headers: string[];
  records: Record<string, string>[];
} {
  const [head = [], ...body] = grid;
  const headers = head.map((h) => h.trim().toLowerCase());
  return {
    headers,
    records: body.map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? '').trim()]))),
  };
}

/** Cells → CSV text (comma, quoted when needed), with a BOM so Excel reads UTF-8 Vietnamese. */
export function toCsv(rows: (string | number | boolean | null | undefined)[][]): string {
  const cell = (v: string | number | boolean | null | undefined) => {
    const t = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/**
 * Cell text → JSON value for the CSMS. An empty cell is left out (the CSMS keeps the saved value,
 * or uses the default for a new entry); text that is not a number stays text, so the CSMS reports it.
 */
export function numberCell(cell: string | undefined): number | string | undefined {
  const t = (cell ?? '').trim();
  if (!t) return undefined;
  const n = Number(t.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : t;
}

/** "true", "1", "có", "x" → true; "false", "0", "không" → false; empty → left out. */
export function booleanCell(cell: string | undefined): boolean | string | undefined {
  const t = (cell ?? '').trim().toLowerCase();
  if (!t) return undefined;
  if (['true', '1', 'có', 'co', 'x', 'yes'].includes(t)) return true;
  if (['false', '0', 'không', 'khong', 'no'].includes(t)) return false;
  return t;
}

/** Text cell; empty → left out. */
export const textCell = (cell: string | undefined) => {
  const t = (cell ?? '').trim();
  return t ? t : undefined;
};

/** "CCS2", "GB/T", "Type 2", "CHAdeMO" → the API's connector type; unknown text stays as typed. */
export function connectorCell(cell: string | undefined): string | undefined {
  const t = (cell ?? '').trim();
  if (!t) return undefined;
  const k = t.toLowerCase().replace(/[\s/_-]/g, '');
  const map: Record<string, string> = {
    ccs2: 'ccs2',
    ccs: 'ccs2',
    gbt: 'gbt',
    chademo: 'chademo',
    type2: 'type2',
    loai2: 'type2',
    loại2: 'type2',
  };
  return map[k] ?? t;
}

/** Drops keys whose value is undefined (empty cells), so the JSON row only carries given cells. */
export const compact = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** A file's text (UTF-8) or bytes, via FileReader (works in every browser and in the test DOM). */
export function readFileAs(file: Blob, as: 'text'): Promise<string>;
export function readFileAs(file: Blob, as: 'bytes'): Promise<ArrayBuffer>;
export function readFileAs(file: Blob, as: 'text' | 'bytes'): Promise<string | ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string | ArrayBuffer);
    r.onerror = () => reject(new Error('Không đọc được file'));
    if (as === 'text') r.readAsText(file, 'utf-8');
    else r.readAsArrayBuffer(file);
  });
}
