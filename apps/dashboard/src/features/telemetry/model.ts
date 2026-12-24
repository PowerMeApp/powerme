/**
 * T252 — what the Session Telemetry Inspector draws: lines grouped into charts, Vietnamese labels,
 * the power-limit reasons (BR-P76), and live socket samples (T249) turned into the same points as
 * the history (`telemetry-series`), in the same units.
 */
import type {
  LiveTelemetrySample,
  PowerLimitReason,
  SessionTelemetrySeries,
  TelemetryMeasurand,
  TelemetryPoint,
} from '@powerme/shared';

type Line = SessionTelemetrySeries['lines'][number];

export const MEASURAND_LABEL: Record<TelemetryMeasurand, string> = {
  'Energy.Active.Import.Register': 'Điện năng đã sạc',
  'Power.Active.Import': 'Công suất nhận',
  'Power.Offered': 'Công suất trụ cho phép',
  'Current.Import': 'Dòng điện nhận',
  'Current.Offered': 'Dòng điện cho phép',
  Voltage: 'Điện áp',
  SoC: 'Mức pin (SoC)',
  Temperature: 'Nhiệt độ trụ',
};

const UNIT: Record<TelemetryMeasurand, Line['unit']> = {
  'Energy.Active.Import.Register': 'kWh',
  'Power.Active.Import': 'kW',
  'Power.Offered': 'kW',
  'Current.Import': 'A',
  'Current.Offered': 'A',
  Voltage: 'V',
  SoC: '%',
  Temperature: '°C',
};

/** One chart: lines sharing a unit, so they can be compared on one axis. */
export interface ChartGroup {
  value: string;
  label: string;
  unit: Line['unit'];
  measurands: TelemetryMeasurand[];
}

export const GROUPS: ChartGroup[] = [
  {
    value: 'power',
    label: 'Công suất',
    unit: 'kW',
    measurands: ['Power.Active.Import', 'Power.Offered'],
  },
  {
    value: 'energy',
    label: 'Điện năng',
    unit: 'kWh',
    measurands: ['Energy.Active.Import.Register'],
  },
  { value: 'soc', label: 'Mức pin', unit: '%', measurands: ['SoC'] },
  {
    value: 'current',
    label: 'Dòng điện',
    unit: 'A',
    measurands: ['Current.Import', 'Current.Offered'],
  },
  { value: 'voltage', label: 'Điện áp', unit: 'V', measurands: ['Voltage'] },
  { value: 'temperature', label: 'Nhiệt độ', unit: '°C', measurands: ['Temperature'] },
];

/** Chart key of a measurand (recharts reads it as a property path, so no dots). */
export const key = (m: TelemetryMeasurand) => m.replaceAll('.', '_');

export const REASON_LABEL: Record<Exclude<PowerLimitReason, null>, string> = {
  battery_nearly_full: 'Pin gần đầy, xe tự giảm công suất sạc',
  station_limiting_power: 'Trụ nóng, đang tự giới hạn công suất',
  station_sharing_power: 'Trụ đang chia công suất cho phiên khác',
};

const isMeasurand = (m: string): m is TelemetryMeasurand => m in UNIT;

/** Same conversion as the CSMS (`toLineUnit`); null = a unit the line cannot show. */
export function liveValue(s: LiveTelemetrySample, startWh: number): number | null {
  const v = Number(s.value);
  if (!Number.isFinite(v)) return null;
  switch (s.measurand) {
    case 'Energy.Active.Import.Register':
      if (s.unit !== null && s.unit !== 'Wh' && s.unit !== 'kWh') return null;
      return Math.max(0, v * (s.unit === 'kWh' ? 1000 : 1) - startWh) / 1000;
    case 'Power.Active.Import':
    case 'Power.Offered':
      if (s.unit !== null && s.unit !== 'W' && s.unit !== 'kW') return null;
      return s.unit === 'kW' ? v : v / 1000;
    case 'Current.Import':
    case 'Current.Offered':
      return s.unit === null || s.unit === 'A' ? v : null;
    case 'Voltage':
      return s.unit === null || s.unit === 'V' ? v : null;
    case 'SoC':
      return s.unit === null || s.unit === 'Percent' ? v : null;
    case 'Temperature':
      if (s.unit === null || s.unit === 'Celsius') return v;
      if (s.unit === 'Fahrenheit') return Math.round((((v - 32) * 5) / 9) * 10) / 10;
      if (s.unit === 'K') return Math.round((v - 273.15) * 10) / 10;
      return null;
    default:
      return null;
  }
}

/** Points kept per line in the browser while live (a full day of 10 s samples is 8 640). */
export const LIVE_CAP = 2000;

/**
 * The history plus live samples: each new total sample (no phase) of a known measurand is added
 * to its line; the current reason follows the newest live power sample (the socket computes it
 * on `Power.Active.Import` rows).
 */
export function mergeLive(
  series: SessionTelemetrySeries,
  samples: readonly LiveTelemetrySample[],
): SessionTelemetrySeries {
  if (samples.length === 0) return series;
  const lines = new Map(series.lines.map((l) => [l.measurand, { ...l, points: [...l.points] }]));
  const reasons = [...series.reasons];
  let current = series.current_reason;
  for (const s of samples) {
    if (s.phase || !isMeasurand(s.measurand)) continue;
    const value = liveValue(s, series.meter_start_wh);
    if (value === null) continue;
    const point: TelemetryPoint = {
      at: s.cp_timestamp,
      value,
      frame_id: s.message_log_id,
      replayed: s.replayed,
    };
    const line = lines.get(s.measurand) ?? {
      measurand: s.measurand,
      unit: UNIT[s.measurand],
      total: 0,
      points: [],
    };
    line.points.push(point);
    line.total += 1;
    if (line.points.length > LIVE_CAP) line.points.splice(0, line.points.length - LIVE_CAP);
    lines.set(s.measurand, line);
    if (s.measurand === 'Power.Active.Import' && !s.replayed) {
      if (s.power_limit_reason !== current)
        reasons.push({
          at: s.cp_timestamp,
          frame_id: s.message_log_id,
          reason: s.power_limit_reason,
        });
      current = s.power_limit_reason;
    }
  }
  const order = Object.keys(UNIT) as TelemetryMeasurand[];
  return {
    ...series,
    lines: order.flatMap((m) => {
      const l = lines.get(m);
      return l && l.points.length ? [l] : [];
    }),
    reasons,
    current_reason: current,
  };
}

/** Chart rows of a group: one per timestamp, a column per measurand, plus the frame of the row. */
export function chartRows(series: SessionTelemetrySeries, group: ChartGroup) {
  const rows = new Map<string, Record<string, number | string | null>>();
  for (const line of series.lines) {
    if (!group.measurands.includes(line.measurand)) continue;
    for (const p of line.points) {
      const row = rows.get(p.at) ?? { at: p.at, frame_id: p.frame_id };
      row[key(line.measurand)] = p.value;
      row['frame_id'] ??= p.frame_id;
      rows.set(p.at, row);
    }
  }
  return [...rows.values()].sort((a, b) => String(a['at']).localeCompare(String(b['at'])));
}

/** Groups with at least one line, and the measurands the charger never sent (BR-P75 note). */
export function available(series: SessionTelemetrySeries) {
  const sent = new Set(series.lines.map((l) => l.measurand));
  return {
    groups: GROUPS.filter((g) => g.measurands.some((m) => sent.has(m))),
    missing: (Object.keys(UNIT) as TelemetryMeasurand[]).filter((m) => !sent.has(m)),
  };
}

export const DIRECTION = { in: 'Trụ → CSMS', out: 'CSMS → Trụ' } as const;
export const MESSAGE_TYPE: Record<2 | 3 | 4, string> = {
  2: 'Yêu cầu',
  3: 'Trả lời',
  4: 'Lỗi',
};
