/**
 * QA-18 / ADR-0022 — thông số pin xe theo từng phiên.
 *
 * Trụ DC CCS2 nhận từ xe (DIN 70121 / ISO 15118-2) điện áp / dòng / công suất tối đa, dung lượng pin,
 * SoC, FullSOC / BulkSOC. OCPP 1.6J chỉ có measurand SoC, nên trụ gửi phần còn lại bằng DataTransfer:
 *   vendorId  `vn.powerme.evinfo`      (reverse-DNS, theo khuyến nghị OCA "Customizing OCPP")
 *   messageId `NotifyEVChargingNeeds`  (tên bản tin tương ứng của OCPP 2.0.1)
 *   data      chuỗi JSON {connectorId, transactionId, timestamp?, chargingNeeds:{requestedEnergyTransfer:
 *             'DC', dcChargingParameters:{evMaxVoltage, evMaxCurrent, evMaxPower?, evEnergyCapacity?,
 *             energyAmount?, stateOfCharge?, fullSoC?, bulkSoC?}}}  — cùng tên trường với OCPP 2.0.1.
 *
 * CSMS lưu một dòng mỗi phiên (session_ev_charging_needs, bản sau ghi đè) và Driver API dùng nó để nói
 * "xe nhận tối đa X kW ở súng này, còn ~Y phút tới 80 %". Không có dữ liệu (trụ thật không gửi, xe
 * không gửi) → Driver API trả null, app hiện như trước. Trụ Ruihua thật CHƯA được xác nhận gửi bản tin
 * này: đây là phần mở rộng của PowerMe, chạy với simulator.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DB, Db } from '../db/db.module.js';

export const EV_INFO_VENDOR = 'vn.powerme.evinfo';
export const EV_INFO_MESSAGE = 'NotifyEVChargingNeeds';
/** Giới hạn độ dài `data` nhận vào (bản tin thật ~350 ký tự). */
const DATA_MAX = 2048;

export interface EvChargingNeeds {
  connectorId: number;
  transactionId: number;
  cpTimestamp: Date | null;
  evMaxVoltageV: number;
  evMaxCurrentA: number;
  evMaxPowerW: number | null;
  evEnergyCapacityWh: number | null;
  energyAmountWh: number | null;
  stateOfCharge: number | null;
  fullSoc: number | null;
  bulkSoc: number | null;
}

const int = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const optInt = (v: unknown, min: number, max: number): number | null | undefined =>
  v === undefined || v === null ? null : int(v, min, max) ? (v as number) : undefined;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** `data` của DataTransfer → thông số, hoặc null nếu sai dạng (CSMS trả Rejected). */
export function parseEvChargingNeeds(data: unknown): EvChargingNeeds | null {
  if (typeof data !== 'string' || data.length > DATA_MAX) return null;
  let j: unknown;
  try {
    j = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObj(j) || !int(j['connectorId'], 1, 2) || !int(j['transactionId'], 1, 2_147_483_647))
    return null;
  const needs = j['chargingNeeds'];
  if (!isObj(needs) || needs['requestedEnergyTransfer'] !== 'DC') return null;
  const p = needs['dcChargingParameters'];
  if (!isObj(p) || !int(p['evMaxVoltage'], 1, 1500) || !int(p['evMaxCurrent'], 1, 1000))
    return null;
  const opt = {
    evMaxPowerW: optInt(p['evMaxPower'], 1, 1_000_000),
    evEnergyCapacityWh: optInt(p['evEnergyCapacity'], 1, 500_000),
    energyAmountWh: optInt(p['energyAmount'], 0, 500_000),
    stateOfCharge: optInt(p['stateOfCharge'], 0, 100),
    fullSoc: optInt(p['fullSoC'], 0, 100),
    bulkSoc: optInt(p['bulkSoC'], 0, 100),
  };
  if (Object.values(opt).some((v) => v === undefined)) return null;
  let cpTimestamp: Date | null = null;
  if (j['timestamp'] !== undefined) {
    const t = typeof j['timestamp'] === 'string' ? new Date(j['timestamp']) : null;
    if (!t || Number.isNaN(t.getTime())) return null;
    cpTimestamp = t;
  }
  return {
    connectorId: j['connectorId'] as number,
    transactionId: j['transactionId'] as number,
    cpTimestamp,
    evMaxVoltageV: p['evMaxVoltage'] as number,
    evMaxCurrentA: p['evMaxCurrent'] as number,
    ...(opt as {
      evMaxPowerW: number | null;
      evEnergyCapacityWh: number | null;
      energyAmountWh: number | null;
      stateOfCharge: number | null;
      fullSoc: number | null;
      bulkSoc: number | null;
    }),
  };
}

export type DataTransferStatus = 'Accepted' | 'Rejected' | 'UnknownMessageId';

@Injectable()
export class EvChargingNeedsService {
  private readonly logger = new Logger(EvChargingNeedsService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * DataTransfer `vn.powerme.evinfo` từ trụ `chargePointId`. Phiên phải là của chính trụ đó (tìm theo
   * transaction_no + charge_point_id + connector_no), không thì Rejected — trụ không ghi được vào phiên
   * của trụ khác.
   */
  async record(
    chargePointId: number,
    messageId: unknown,
    data: unknown,
    receivedAt: Date,
  ): Promise<DataTransferStatus> {
    if (messageId !== EV_INFO_MESSAGE) return 'UnknownMessageId';
    const n = parseEvChargingNeeds(data);
    if (!n) return 'Rejected';
    const r = await this.db.$client.query(
      `INSERT INTO session_ev_charging_needs (session_id,ev_max_voltage_v,ev_max_current_a,ev_max_power_w,
         ev_energy_capacity_wh,energy_amount_wh,state_of_charge,full_soc,bulk_soc,cp_timestamp,received_at)
       SELECT s.id,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13 FROM sessions s
        WHERE s.transaction_no=$1 AND s.charge_point_id=$2 AND s.connector_no=$3
       ON CONFLICT (session_id) DO UPDATE SET ev_max_voltage_v=EXCLUDED.ev_max_voltage_v,
         ev_max_current_a=EXCLUDED.ev_max_current_a,ev_max_power_w=EXCLUDED.ev_max_power_w,
         ev_energy_capacity_wh=EXCLUDED.ev_energy_capacity_wh,energy_amount_wh=EXCLUDED.energy_amount_wh,
         state_of_charge=EXCLUDED.state_of_charge,full_soc=EXCLUDED.full_soc,bulk_soc=EXCLUDED.bulk_soc,
         cp_timestamp=EXCLUDED.cp_timestamp,received_at=EXCLUDED.received_at,updated_at=now()`,
      [
        n.transactionId,
        chargePointId,
        n.connectorId,
        n.evMaxVoltageV,
        n.evMaxCurrentA,
        n.evMaxPowerW,
        n.evEnergyCapacityWh,
        n.energyAmountWh,
        n.stateOfCharge,
        n.fullSoc,
        n.bulkSoc,
        n.cpTimestamp,
        receivedAt,
      ],
    );
    if (!r.rowCount) {
      this.logger.warn(
        `EV info: trụ ${chargePointId} gửi cho giao dịch ${n.transactionId}/súng ${n.connectorId} không có`,
      );
      return 'Rejected';
    }
    return 'Accepted';
  }
}

/** Thông số trụ dùng để đối chiếu (danh mục QA-17 + công suất súng). */
export interface ChargerLimits {
  gunKw: number | null;
  minVoltageV: number | null;
  maxVoltageV: number | null;
  maxCurrentA: number | null;
}

export interface EvFit {
  /** Điện áp tối đa của xe ≥ điện áp tối thiểu trụ cấp được (không biết dải trụ → null). */
  voltage_ok: boolean | null;
  /** Công suất tối đa xe nhận ở súng này (kW). */
  effective_kw: number | null;
  /** Ai giới hạn: `vehicle` (xe), `charger` (súng/trụ). */
  limited_by: 'vehicle' | 'charger' | null;
  /** Phút ước tính tới BulkSOC (thường 80 %) / FullSOC ở công suất trên, không tính giảm dần cuối pin. */
  est_minutes_to_bulk: number | null;
  est_minutes_to_full: number | null;
}

/**
 * QA-18: xe này ở súng này. effective_kw = min(súng, công suất xe, điện áp xe × min(dòng xe, dòng trụ)).
 * Dùng điện áp TỐI ĐA của xe nên là cận trên (thực tế điện áp pin thấp hơn khi SoC thấp). Thời gian =
 * năng lượng còn thiếu / effective_kw — ước tính lạc quan, app ghi "khoảng".
 */
export function evFit(
  needs: {
    evMaxVoltageV: number;
    evMaxCurrentA: number;
    evMaxPowerW: number | null;
    evEnergyCapacityWh: number | null;
    fullSoc: number | null;
    bulkSoc: number | null;
  },
  charger: ChargerLimits,
  socNow: number | null,
): EvFit {
  const voltage_ok =
    charger.minVoltageV === null ? null : needs.evMaxVoltageV >= charger.minVoltageV;
  const kw = (v: number, a: number) => (v * a) / 1000;
  // Phía xe: công suất tối đa của xe và điện áp × dòng tối đa của xe.
  const vehicleKw = Math.min(
    needs.evMaxPowerW === null ? Infinity : needs.evMaxPowerW / 1000,
    kw(needs.evMaxVoltageV, needs.evMaxCurrentA),
  );
  // Phía trụ: công suất súng và điện áp xe × dòng tối đa của trụ (danh mục QA-17).
  const chargerKw = Math.min(
    charger.gunKw !== null && charger.gunKw > 0 ? charger.gunKw : Infinity,
    charger.maxCurrentA === null ? Infinity : kw(needs.evMaxVoltageV, charger.maxCurrentA),
  );
  let effective_kw: number | null;
  let limited_by: EvFit['limited_by'];
  if (voltage_ok === false) {
    effective_kw = 0;
    limited_by = 'charger';
  } else {
    const best = Math.min(vehicleKw, chargerKw);
    effective_kw = Number.isFinite(best) ? Math.round(best * 10) / 10 : null;
    limited_by = vehicleKw < chargerKw ? 'vehicle' : chargerKw < vehicleKw ? 'charger' : null;
  }
  const minutes = (target: number | null) => {
    if (target === null || socNow === null || needs.evEnergyCapacityWh === null || !effective_kw)
      return null;
    if (socNow >= target) return 0;
    const kwh = ((target - socNow) / 100) * (needs.evEnergyCapacityWh / 1000);
    return Math.ceil((kwh / effective_kw) * 60);
  };
  return {
    voltage_ok,
    effective_kw,
    limited_by,
    est_minutes_to_bulk: minutes(needs.bulkSoc),
    est_minutes_to_full: minutes(needs.fullSoc),
  };
}
