import { evFit } from './ev-charging-needs.js';
import type { PoolClient } from 'pg';
import type { ChargeSettlementService } from './charge-settlement.service.js';
import { ChargingError } from './charging-error.js';
import {
  budgetMinutes,
  estimateTimeLeft,
  recentPower,
  type PowerSample,
  type TimeLeftEstimate,
} from './time-left.js';
type Meter = Awaited<ReturnType<ChargeSettlementService['meteredProgress']>>;

// Reuse the caller's client, including inside progress's chargeTransaction.
export async function readTimeLeft(
  c: PoolClient,
  connectorId: string,
  settlement: ChargeSettlementService,
  staleMs: number,
  sessionId?: number,
  suppliedMeter?: Meter,
): Promise<TimeLeftEstimate> {
  const r = (
    await c.query(
      `SELECT now() AS now,c.status AS connector_status,cp.is_online,st.operator_id,st.id::text AS site_id,
      cp.lifecycle='in_service' AND cp.last_message_at BETWEEN now()-$2*interval '1 millisecond' AND now()
        AND c.status_changed_at<=now()
        AND (cp.online_changed_at IS NULL OR c.status_changed_at>=cp.online_changed_at) AS fresh,cp.current_epoch,cp.id AS cp_id,
      s.id,s.status,s.billing_mode,s.limit_value,s.received_started_at,s.received_stopped_at,
      s.meter_stop_wh,s.active_count,n.received_at AS battery_received_at,n.cp_timestamp AS battery_cp_at,n.state_of_charge,n.ev_energy_capacity_wh,n.ev_max_power_w,n.ev_max_voltage_v,n.ev_max_current_a,
      c.max_power_kw,pm.min_voltage_v,pm.max_voltage_v,pm.max_current_a,cp.online_changed_at,vm.battery_capacity_kwh AS model_capacity_kwh,coalesce(vm.battery_capacity_kwh,60)*1000 AS profile_capacity_wh
     FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id JOIN sites st ON st.id=cp.site_id
     LEFT JOIN charge_point_models pm ON pm.id=cp.model_id
     LEFT JOIN LATERAL (
       SELECT s.*,count(*) OVER () AS active_count FROM sessions s
       WHERE s.connector_id=c.id AND (($3::bigint IS NOT NULL AND s.id=$3) OR
         ($3::bigint IS NULL AND s.received_stopped_at IS NULL AND s.meter_stop_wh IS NULL
           AND s.status IN ('active','paused','stopping','orphaned','review')))
       ORDER BY s.received_started_at DESC,s.id DESC LIMIT 1
     ) s ON true LEFT JOIN session_ev_charging_needs n ON n.session_id=s.id
     LEFT JOIN vehicles v ON v.id=s.vehicle_id LEFT JOIN vehicle_models vm ON vm.id=v.vehicle_model_id
     WHERE c.id=$1`,
      [connectorId, staleMs, sessionId ?? null],
    )
  ).rows[0];
  if (!r) throw new ChargingError('not_found');
  const input = {
    now: r.now as Date,
    online: r.is_online === true,
    fresh: r.fresh === true,
    connectorStatus: r.connector_status as string,
    status: r.status ?? '',
    startedAt: (r.received_started_at ?? r.now) as Date,
    stopped: r.received_stopped_at != null || r.meter_stop_wh != null,
    mode: r.billing_mode ?? '',
    limit: r.limit_value == null ? null : Number(r.limit_value),
    consumedWh: null as number | null,
    powerW: null as number | null,
    historyMinutes: [] as number[],
    costMinutes: null as number | null,
    soc: null as number | null,
    socFresh: false,
    capacityWh: null as number | null,
    capabilityW: null as number | null,
    capacitySource: undefined as string | undefined,
  };
  if (!r.id) return estimateTimeLeft(input);
  if (Number(r.active_count) > 1)
    return { ...estimateTimeLeft({ ...input, status: '' }), reason: 'ambiguous_session' };
  const initial = estimateTimeLeft(input);
  if (initial.kind === 'limit' || initial.reason !== 'insufficient_history') return initial;
  const samples = (
    await c.query<PowerSample>(
      `SELECT m.received_at AS "receivedAt",m.cp_timestamp AS "cpAt",m.value::float8 AS value,m.unit,m.measurand
     FROM meter_values m JOIN sessions s ON s.id=m.session_id
     JOIN charge_points cp ON cp.id=s.charge_point_id
     JOIN charge_point_connections e ON e.charge_point_id=cp.id AND e.epoch=m.epoch
     WHERE m.session_id=$1 AND m.epoch=cp.current_epoch AND NOT m.replayed AND m.phase IS NULL
       AND m.received_at BETWEEN greatest(s.received_started_at,cp.online_changed_at,e.opened_at,now()-interval '7 minutes') AND now()
       AND e.closed_at IS NULL
       AND ((m.measurand='Power.Active.Import' AND m.unit IN ('W','kW')) OR
            (m.measurand='Energy.Active.Import.Register' AND m.unit IN ('Wh','kWh')))
     ORDER BY m.measurand,m.cp_timestamp,m.received_at,m.id`,
      [r.id],
    )
  ).rows;
  const power = samples.filter((s) => s.measurand === 'Power.Active.Import');
  input.powerW = recentPower(power, input.now);
  // A present but invalid/partial power stream does not silently become a different signal.
  if (!power.length)
    input.powerW = recentPower(
      samples.filter((s) => s.measurand === 'Energy.Active.Import.Register'),
      input.now,
    );
  if (input.mode === 'full') {
    const soc = (
      await c.query<{ value: number }>(
        `SELECT m.value::float8 AS value FROM meter_values m
       JOIN charge_point_connections e ON e.charge_point_id=$2 AND e.epoch=m.epoch
       WHERE m.session_id=$1 AND m.measurand='SoC' AND m.phase IS NULL AND NOT m.replayed
         AND (m.unit='Percent' OR m.unit IS NULL) AND m.value BETWEEN 0 AND 100
         AND m.epoch=$3 AND e.closed_at IS NULL AND m.received_at>=e.opened_at
         AND abs(extract(epoch FROM (m.received_at-m.cp_timestamp)))<=60
         AND m.received_at BETWEEN greatest($4::timestamptz,now()-interval '60 seconds') AND now()
       ORDER BY m.cp_timestamp DESC,m.received_at DESC,m.id DESC LIMIT 1`,
        [r.id, r.cp_id, r.current_epoch, r.online_changed_at],
      )
    ).rows[0];
    const batteryAge =
      r.battery_received_at == null
        ? Infinity
        : input.now.getTime() - r.battery_received_at.getTime();
    const batteryCurrent =
      batteryAge >= 0 && batteryAge <= 60000 && r.battery_received_at >= r.online_changed_at;
    const batterySocLive =
      batteryCurrent &&
      r.battery_cp_at != null &&
      Math.abs(r.battery_received_at - r.battery_cp_at) <= 60000;
    input.soc = soc?.value ?? (batterySocLive ? r.state_of_charge : null);
    input.socFresh = input.soc !== null;
    input.capacityWh = Number(r.ev_energy_capacity_wh ?? r.profile_capacity_wh);
    input.capacitySource =
      r.ev_energy_capacity_wh != null
        ? 'ev_report'
        : r.model_capacity_kwh != null
          ? 'vehicle_profile'
          : 'default_60kwh';
    if (batteryCurrent) {
      const fit = evFit(
        {
          evMaxVoltageV: r.ev_max_voltage_v,
          evMaxCurrentA: r.ev_max_current_a,
          evMaxPowerW: r.ev_max_power_w,
          evEnergyCapacityWh: input.capacityWh,
          fullSoc: 100,
          bulkSoc: 80,
        },
        {
          gunKw: r.max_power_kw == null ? null : Number(r.max_power_kw),
          minVoltageV: r.min_voltage_v,
          maxVoltageV: r.max_voltage_v,
          maxCurrentA: r.max_current_a,
        },
        input.soc,
      );
      if (fit.voltage_ok === true && fit.effective_kw !== null)
        input.capabilityW = fit.effective_kw * 1000;
    }
  }
  if (['energy_kwh', 'amount_vnd'].includes(input.mode)) {
    const meter =
      suppliedMeter === undefined
        ? await settlement.meteredProgress(c, Number(r.id), Math.min(staleMs, 60000))
        : suppliedMeter;
    if (
      meter?.fresh &&
      meter.consumedMilliWh >= 0n &&
      meter.consumedMilliWh <= BigInt(Number.MAX_SAFE_INTEGER) * 1000n
    ) {
      input.consumedWh = Number(meter.consumedMilliWh) / 1000;
      if (
        input.mode === 'amount_vnd' &&
        meter.costQuality === 'exact' &&
        meter.bounds?.quality === 'exact' &&
        input.powerW &&
        input.limit !== null
      ) {
        const remaining = Math.max(0, input.limit - meter.bounds.maxVnd);
        if (meter.pricingClock === 'csms') {
          const windows = await settlement.tariffWindows(
            c,
            r.operator_id,
            r.received_started_at,
            r.received_started_at,
            r.site_id,
          );
          if (windows.length === 1)
            input.costMinutes = budgetMinutes(remaining, input.powerW, input.now, [
              { ...windows[0]!, starts: input.now, ends: new Date(input.now.getTime() + 86400000) },
            ]);
        } else {
          const windows = await settlement.tariffWindows(
            c,
            r.operator_id,
            input.now,
            new Date(input.now.getTime() + 86400000),
            r.site_id,
          );
          input.costMinutes = budgetMinutes(remaining, input.powerW, input.now, windows);
        }
      }
    }
  }
  if (input.costMinutes !== null && input.costMinutes > 1440) input.costMinutes = null;
  const limit = estimateTimeLeft(input);
  if (limit.kind === 'limit' || limit.reason !== 'insufficient_history') return limit;
  input.historyMinutes = (
    await c.query<{ minutes: number }>(
      `SELECT extract(epoch FROM (received_stopped_at-received_started_at))/60 AS minutes
     FROM sessions WHERE charge_point_id=$1 AND id<>$2 AND status IN ('closed','reconciled')
       AND received_stopped_at IS NOT NULL AND received_stopped_at<=now()
       AND received_started_at<received_stopped_at AND meter_stop_wh>=meter_start_wh AND energy_wh>0
     ORDER BY received_stopped_at DESC,id DESC LIMIT 30`,
      [r.cp_id, r.id],
    )
  ).rows.map((h) => Number(h.minutes));
  return estimateTimeLeft(input);
}
