/** T173 catalog import: the three readers (paste, CSV, xlsx) give the same rows for the CSMS. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseDelimited, toCsv, toRecords } from '../src/core/import/table';
import { readXlsx } from '../src/core/import/xlsx';
import { MODEL_COLUMNS, modelRowOf } from '../src/features/chargePointModels/importSpec';
import { vehicleRowOf } from '../src/features/vehicleModels/importSpec';
import { project, unproject, zoomAround } from '../src/features/sites/SiteLocationPicker';

const HEAD = MODEL_COLUMNS.filter((h) => !/^gun[3-8]_/.test(h)).join('\t');
const EUG =
  'RHDC200K-YJ-EUG\tRuihua\tYJ-EU\tYJ\t200\t200\t1000\tCCS2\t200\tGB/T\t250\ttrue\tCấp bảo vệ: IP55';
const L7 = 'RHAC7K-L7-EU\tRuihua\tL7-EU\tL7\t7\t200\t250\tType 2\t32\t\t\ttrue\t';

const EXPECTED = [
  {
    code: 'RHDC200K-YJ-EUG',
    vendor: 'Ruihua',
    series: 'YJ-EU',
    display_prefix: 'YJ',
    rated_power_kw: 200,
    min_voltage_v: 200,
    max_voltage_v: 1000,
    connectors: [
      { type: 'ccs2', max_current_a: 200 },
      { type: 'gbt', max_current_a: 250 },
    ],
    is_active: true,
    specs: { 'Cấp bảo vệ': 'IP55' },
  },
  {
    code: 'RHAC7K-L7-EU',
    vendor: 'Ruihua',
    series: 'L7-EU',
    display_prefix: 'L7',
    rated_power_kw: 7,
    min_voltage_v: 200,
    max_voltage_v: 250,
    connectors: [{ type: 'type2', max_current_a: 32 }],
    is_active: true,
  },
];

const rowsOf = (grid: string[][]) => toRecords(grid).records.map(modelRowOf);

describe('catalog import readers', () => {
  it('pasted Excel cells (tab-separated) → model rows', () => {
    expect(rowsOf(parseDelimited([HEAD, EUG, L7].join('\n')))).toEqual(EXPECTED);
  });

  it('CSV with ";" (Vietnamese Excel), quotes and a BOM gives the same rows', () => {
    const csv =
      '﻿' +
      [HEAD, EUG, L7]
        .map((l) =>
          l
            .split('\t')
            .map((c) => (c.includes(':') ? `"${c}"` : c))
            .join(';'),
        )
        .join('\r\n');
    expect(rowsOf(parseDelimited(csv))).toEqual(EXPECTED);
  });

  it('.xlsx (shared strings, numbers, booleans, skipped empty cells) gives the same rows', async () => {
    const bytes = readFileSync(path.join(__dirname, 'fixtures', 'charge-point-models.xlsx'));
    const grid = await readXlsx(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    );
    expect(rowsOf(grid)).toEqual(EXPECTED);
  });

  it('a file that is not an .xlsx is refused with a message', async () => {
    await expect(readXlsx(new TextEncoder().encode('not a zip').buffer)).rejects.toThrow(
      'File không phải .xlsx hợp lệ',
    );
  });

  it('quoted cells keep separators, newlines and doubled quotes', () => {
    expect(parseDelimited('a,b\n"x, y","say ""hi""\nthere"\n', ',')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
    ]);
  });

  it('export → import is a round trip (toCsv quotes what needs it)', () => {
    const csv = toCsv([
      ['code', 'specs'],
      ['X1', 'Cấp bảo vệ: IP55; Dây: 5 m, đen'],
    ]);
    expect(parseDelimited(csv)).toEqual([
      ['code', 'specs'],
      ['X1', 'Cấp bảo vệ: IP55; Dây: 5 m, đen'],
    ]);
  });

  it('vehicle rows: Vietnamese source labels, ignores legacy is_vinfast and empty cells', () => {
    const grid = parseDelimited(
      'brand\tmodel_name\tconnector_type\tbattery_capacity_kwh\tis_vinfast\tspec_source\tspec_source_url\n' +
        'VinFast\tVF 8\tCCS2\t87,7\tcó\tHãng công bố\thttps://vinfastauto.com\n' +
        'BYD\tAtto 3\tccs2\t\tkhông\tƯớc lượng\t\n',
    );
    expect(toRecords(grid).records.map(vehicleRowOf)).toEqual([
      {
        brand: 'VinFast',
        model_name: 'VF 8',
        connector_type: 'ccs2',
        battery_capacity_kwh: 87.7,
        spec_source: 'manufacturer',
        spec_source_url: 'https://vinfastauto.com',
      },
      {
        brand: 'BYD',
        model_name: 'Atto 3',
        connector_type: 'ccs2',
        spec_source: 'estimate',
      },
    ]);
  });

  it('text that is not a number stays text, so the CSMS names the bad cell', () => {
    const [row] = rowsOf(
      parseDelimited([HEAD, EUG.replace('\t200\t200\t', '\tabc\t200\t')].join('\n')),
    );
    expect(row!['rated_power_kw']).toBe('abc');
  });
});

describe('map picker maths (Web Mercator)', () => {
  it('project / unproject round-trip Ho Chi Minh City to 6 decimals', () => {
    const p = project(10.776889, 106.700806, 15);
    const back = unproject(p.x, p.y, 15);
    expect(back.latitude).toBeCloseTo(10.776889, 6);
    expect(back.longitude).toBeCloseTo(106.700806, 6);
  });

  it('zooming around a point keeps that point under the cursor', () => {
    const center = { latitude: 10.78, longitude: 106.7 };
    const [w, h, px, py] = [600, 320, 450, 80];
    const at = (c: typeof center, z: number) => {
      const p = project(c.latitude, c.longitude, z);
      return unproject(p.x - w / 2 + px, p.y - h / 2 + py, z);
    };
    const under = at(center, 12);
    const next = zoomAround(center, 12, 13, px, py, w, h);
    expect(at(next, 13).latitude).toBeCloseTo(under.latitude, 6);
    expect(at(next, 13).longitude).toBeCloseTo(under.longitude, 6);
  });
});
