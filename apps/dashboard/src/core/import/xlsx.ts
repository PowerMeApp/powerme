/**
 * T173: read the first worksheet of an .xlsx file in the browser, without a library. An .xlsx is a
 * zip of XML parts: we read the zip's central directory, inflate the parts we need with the
 * browser's DecompressionStream("deflate-raw"), and read cells with DOMParser. Supports what Excel,
 * LibreOffice and Google Sheets write for a plain table: shared strings, inline strings, numbers and
 * booleans. Formulas give their cached value. Dates arrive as serial numbers (the catalogs have none).
 */

class XlsxError extends Error {}

const MAX_XML_BYTES = 16 * 1024 * 1024;
const XLSX_COLUMN_COUNT = 16_384;

interface Entry {
  method: number;
  compressedSize: number;
  offset: number;
}

/** File name → where its data starts, read from the zip's central directory. */
function zipEntries(buf: ArrayBuffer): Map<string, Entry> {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65_557); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new XlsxError('not a zip');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const names = new TextDecoder();
  const out = new Map<string, Entry>();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new XlsxError('bad central directory');
    const method = v.getUint16(p + 10, true);
    const compressedSize = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = names.decode(new Uint8Array(buf, p + 46, nameLen));
    // Data starts after the local header, whose name / extra lengths may differ from the central one.
    const offset = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    out.set(name, { method, compressedSize, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function readPart(buf: ArrayBuffer, e: Entry): Promise<string> {
  const data = new Uint8Array(buf, e.offset, e.compressedSize);
  const tooLarge = () => new XlsxError('Dữ liệu bên trong file Excel quá lớn');
  if (e.method === 0) {
    if (data.byteLength > MAX_XML_BYTES) throw tooLarge();
    return new TextDecoder().decode(data);
  }
  if (e.method !== 8) throw new XlsxError(`compression ${e.method}`);
  let bytes = 0;
  const bound = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > MAX_XML_BYTES) throw tooLarge();
      controller.enqueue(chunk);
    },
  });
  const stream = new Response(data)
    .body!.pipeThrough(new DecompressionStream('deflate-raw'))
    .pipeThrough(bound);
  return new Response(stream).text();
}

const xml = (text: string) => new DOMParser().parseFromString(text, 'application/xml');
const byTag = (node: Document | Element, tag: string) =>
  Array.from(node.getElementsByTagNameNS('*', tag));

/** "C12" → 2 (0-based column). */
function columnOf(ref: string): number {
  const col = /^([A-Z]{1,3})[1-9]\d*$/.exec(ref)?.[1];
  if (!col) throw new XlsxError('Địa chỉ ô trong file Excel không hợp lệ');
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  if (n > XLSX_COLUMN_COUNT) throw new XlsxError('Địa chỉ ô trong file Excel không hợp lệ');
  return n - 1;
}

/** The first worksheet as rows of text cells (empty rows dropped), or throws when unreadable. */
export async function readXlsx(file: Blob | ArrayBuffer): Promise<string[][]> {
  // Duck-typed: an ArrayBuffer from another realm (iframe, test DOM) fails `instanceof`.
  const buf =
    typeof (file as Blob).arrayBuffer === 'function'
      ? await (file as Blob).arrayBuffer()
      : (file as ArrayBuffer);
  let entries: Map<string, Entry>;
  try {
    entries = zipEntries(buf);
  } catch {
    throw new Error('File không phải .xlsx hợp lệ');
  }
  const part = async (name: string) => {
    const e = entries.get(name);
    return e ? readPart(buf, e) : null;
  };
  // The first sheet in workbook order, resolved through the workbook relationships.
  const workbook = await part('xl/workbook.xml');
  const rels = await part('xl/_rels/workbook.xml.rels');
  let sheetPath = 'xl/worksheets/sheet1.xml';
  if (workbook && rels) {
    const first = byTag(xml(workbook), 'sheet')[0];
    const rid = first?.getAttributeNS(
      'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
      'id',
    );
    const target = byTag(xml(rels), 'Relationship')
      .find((r) => r.getAttribute('Id') === rid)
      ?.getAttribute('Target');
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  const sheet = await part(sheetPath);
  if (!sheet) throw new Error('File .xlsx không có trang tính nào');
  const sharedText = await part('xl/sharedStrings.xml');
  const shared = sharedText
    ? byTag(xml(sharedText), 'si').map((si) =>
        byTag(si, 't')
          .map((t) => t.textContent ?? '')
          .join(''),
      )
    : [];

  const rows: string[][] = [];
  for (const r of byTag(xml(sheet), 'row')) {
    const cells: string[] = [];
    for (const c of byTag(r, 'c')) {
      const ref = c.getAttribute('r');
      const col = ref ? columnOf(ref) : cells.length;
      const type = c.getAttribute('t');
      const v = byTag(c, 'v')[0]?.textContent ?? '';
      let text: string;
      if (type === 's') text = shared[Number(v)] ?? '';
      else if (type === 'inlineStr')
        text = byTag(c, 't')
          .map((t) => t.textContent ?? '')
          .join('');
      else if (type === 'b') text = v === '1' ? 'true' : 'false';
      else text = v;
      while (cells.length < col) cells.push('');
      cells[col] = text.trim();
    }
    if (cells.some((x) => x !== '')) rows.push(cells);
  }
  return rows;
}
