import type { PoolClient } from 'pg';
import {
  estimateTimeLeft,
  recentPower,
  type PowerSample,
  type TimeLeftEstimate,
  type EstimateInput,
} from './time-left.js';
import { evFit } from './ev-charging-needs.js';

// Four set queries for the complete candidate set; no settlement calls or per-connector I/O.
export async function readTimeLeftBatch(
  c: PoolClient,
  ids: string[],
  staleMs: number,
): Promise<Map<string, TimeLeftEstimate>> {
  const result = new Map<string, TimeLeftEstimate>();
  if (!ids.length) return result;
  const rows = (
    await c.query(
      `SELECT c.id::text AS connector_id,c.status AS connector_status,cp.id AS cp_id,cp.is_online,
      now() AS now,cp.current_epoch,cp.online_changed_at,e.opened_at,
      cp.lifecycle='in_service' AND cp.last_message_at BETWEEN now()-$2*interval '1 millisecond' AND now()
        AND c.status_changed_at<=now()
        AND (cp.online_changed_at IS NULL OR c.status_changed_at>=cp.online_changed_at) AS fresh,
      s.id::text AS session_id,s.status,s.billing_mode,s.limit_value,s.received_started_at,s.cp_started_at,s.meter_start_wh,s.active_count,
      NOT EXISTS(SELECT 1 FROM session_status_history h WHERE h.session_id=s.id AND h.event='METER_EVIDENCE_CONFLICT') AS energy_valid,
      n.received_at AS battery_at,n.cp_timestamp AS battery_cp_at,n.state_of_charge,n.ev_energy_capacity_wh,
      n.ev_max_voltage_v,n.ev_max_current_a,n.ev_max_power_w,c.max_power_kw,pm.min_voltage_v,pm.max_voltage_v,pm.max_current_a,
      vm.battery_capacity_kwh AS model_capacity_kwh
     FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
     LEFT JOIN charge_point_connections e ON e.charge_point_id=cp.id AND e.epoch=cp.current_epoch AND e.closed_at IS NULL
     LEFT JOIN charge_point_models pm ON pm.id=cp.model_id
     LEFT JOIN LATERAL (SELECT s.*,count(*) OVER () AS active_count FROM sessions s
       WHERE s.connector_id=c.id AND s.received_stopped_at IS NULL AND s.meter_stop_wh IS NULL
         AND s.status IN ('active','paused','stopping','orphaned','review')
       ORDER BY s.received_started_at DESC,s.id DESC LIMIT 1) s ON true
     LEFT JOIN session_ev_charging_needs n ON n.session_id=s.id
     LEFT JOIN vehicles v ON v.id=s.vehicle_id LEFT JOIN vehicle_models vm ON vm.id=v.vehicle_model_id
     WHERE c.id=ANY($1::bigint[])`,
      [ids, staleMs],
    )
  ).rows;
  const sessionIds = rows.flatMap((r) =>
    r.session_id && r.billing_mode !== 'timed' ? [r.session_id] : [],
  );
  const energyIds = rows.flatMap((r) =>
    r.session_id && r.billing_mode === 'energy_kwh' ? [r.session_id] : [],
  );
  const cpIds = [...new Set(rows.map((r) => String(r.cp_id)))];
  const history = (
    await c.query(
      `WITH ranked AS (SELECT charge_point_id,extract(epoch FROM (received_stopped_at-received_started_at))/60 AS minutes,
      row_number() OVER(PARTITION BY charge_point_id ORDER BY received_stopped_at DESC,id DESC) AS rn
      FROM sessions WHERE charge_point_id=ANY($1::bigint[]) AND status IN ('closed','reconciled')
        AND received_stopped_at IS NOT NULL AND received_stopped_at<=now() AND received_stopped_at>received_started_at
        AND meter_stop_wh>=meter_start_wh AND energy_wh>0)
     SELECT charge_point_id::text AS cp_id,array_agg(minutes ORDER BY rn) AS minutes FROM ranked WHERE rn<=30 GROUP BY charge_point_id`,
      [cpIds],
    )
  ).rows;
  const samples = (
    await c.query<PowerSample & { session_id: string }>(
      `SELECT s.id::text AS session_id,m.received_at AS "receivedAt",m.cp_timestamp AS "cpAt",m.value::float8 AS value,m.unit,m.measurand
     FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id
     JOIN charge_point_connections e ON e.charge_point_id=cp.id AND e.epoch=cp.current_epoch AND e.closed_at IS NULL
     JOIN meter_values m ON m.session_id=s.id AND m.epoch=cp.current_epoch
     WHERE s.id=ANY($1::bigint[]) AND NOT m.replayed AND m.phase IS NULL
       AND m.received_at BETWEEN greatest(s.received_started_at,e.opened_at,cp.online_changed_at,now()-interval '7 minutes') AND now()
       AND ((m.measurand='Power.Active.Import' AND m.unit IN ('W','kW')) OR
         (m.measurand='Energy.Active.Import.Register' AND m.unit IN ('Wh','kWh')) OR
         (m.measurand='SoC' AND (m.unit='Percent' OR m.unit IS NULL)))
     ORDER BY s.id,m.measurand,m.cp_timestamp,m.received_at,m.id`,
      [sessionIds],
    )
  ).rows;
  const energy = (
    await c.query(
      `WITH points AS (SELECT s.id,CASE WHEN m.unit='kWh' THEN m.value*1000 ELSE m.value END AS wh,
      m.cp_timestamp,m.received_at,m.id AS sample_id,s.meter_start_wh,
      lag(CASE WHEN m.unit='kWh' THEN m.value*1000 ELSE m.value END) OVER(PARTITION BY s.id ORDER BY m.received_at,m.cp_timestamp,m.id) AS previous,
      lag(m.cp_timestamp) OVER(PARTITION BY s.id ORDER BY m.received_at,m.cp_timestamp,m.id) AS previous_at
     FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id
     JOIN charge_point_connections e ON e.charge_point_id=cp.id AND e.epoch=cp.current_epoch AND e.closed_at IS NULL
     JOIN meter_values m ON m.session_id=s.id AND m.epoch=cp.current_epoch
     WHERE s.id=ANY($1::bigint[]) AND m.received_at>=e.opened_at AND m.received_at>=cp.online_changed_at AND m.measurand='Energy.Active.Import.Register' AND m.phase IS NULL AND NOT m.replayed
       AND m.unit IN ('Wh','kWh') AND m.received_at BETWEEN s.received_started_at AND now())
     SELECT id::text AS session_id,
       bool_and(wh>=meter_start_wh AND (previous IS NULL OR wh>=previous) AND (previous_at IS NULL OR cp_timestamp>=previous_at)
         AND abs(extract(epoch FROM (received_at-cp_timestamp)))<=60) AS valid,
       (array_agg(wh ORDER BY received_at DESC,cp_timestamp DESC,sample_id DESC))[1] AS wh,max(received_at) AS latest_at
     FROM points GROUP BY id`,
      [energyIds],
    )
  ).rows;
  const historyMap = new Map(history.map((h) => [h.cp_id, h.minutes.map(Number) as number[]]));
  const bySession = new Map<string, PowerSample[]>();
  for (const sample of samples) {
    const list = bySession.get(sample.session_id) ?? [];
    list.push(sample);
    bySession.set(sample.session_id, list);
  }
  const energyMap = new Map(energy.map((e) => [e.session_id, e]));
  for (const r of rows) {
    const stream = bySession.get(r.session_id) ?? [];
    const powers = stream.filter((s) => s.measurand === 'Power.Active.Import');
    const powerW = recentPower(
      powers.length
        ? powers
        : stream.filter((s) => s.measurand === 'Energy.Active.Import.Register'),
      r.now,
    );
    const i: EstimateInput = {
      now: r.now,
      online: r.is_online === true,
      fresh: r.fresh === true,
      connectorStatus: r.connector_status,
      status: r.status ?? '',
      startedAt: r.received_started_at ?? r.now,
      stopped: false,
      mode: r.billing_mode ?? '',
      limit: r.limit_value == null ? null : Number(r.limit_value),
      consumedWh: null,
      powerW,
      historyMinutes: historyMap.get(String(r.cp_id)) ?? [],
    };
    const e = energyMap.get(r.session_id);
    // Only the single live epoch with aligned start clocks has batch-safe cumulative evidence.
    if (
      e?.valid &&
      r.energy_valid &&
      r.opened_at &&
      r.opened_at <= r.received_started_at &&
      Math.abs(r.cp_started_at - r.received_started_at) <= 60000 &&
      r.now - e.latest_at <= 60000
    ) {
      const wh = Number(e.wh) - Number(r.meter_start_wh);
      if (Number.isFinite(wh) && wh >= 0 && Number.isSafeInteger(Math.ceil(wh))) i.consumedWh = wh;
    }
    const age = r.battery_at == null ? Infinity : r.now - r.battery_at;
    if (
      i.mode === 'full' &&
      age >= 0 &&
      age <= 60000 &&
      r.battery_at >= r.online_changed_at &&
      r.battery_at >= r.opened_at
    ) {
      const soc = stream
        .filter(
          (s) =>
            s.measurand === 'SoC' &&
            r.now - s.receivedAt.getTime() <= 60000 &&
            Math.abs(s.receivedAt.getTime() - s.cpAt.getTime()) <= 60000,
        )
        .at(-1);
      i.soc =
        soc?.value ??
        (r.battery_cp_at && Math.abs(r.battery_at - r.battery_cp_at) <= 60000
          ? r.state_of_charge
          : null);
      i.socFresh = i.soc != null;
      i.capacityWh = Number(r.ev_energy_capacity_wh ?? (r.model_capacity_kwh ?? 60) * 1000);
      i.capacitySource =
        r.ev_energy_capacity_wh != null
          ? 'ev_report'
          : r.model_capacity_kwh != null
            ? 'vehicle_profile'
            : 'default_60kwh';
      const fit = evFit(
        {
          evMaxVoltageV: r.ev_max_voltage_v,
          evMaxCurrentA: r.ev_max_current_a,
          evMaxPowerW: r.ev_max_power_w,
          evEnergyCapacityWh: i.capacityWh,
          fullSoc: 100,
          bulkSoc: 80,
        },
        {
          gunKw: r.max_power_kw == null ? null : Number(r.max_power_kw),
          minVoltageV: r.min_voltage_v,
          maxVoltageV: r.max_voltage_v,
          maxCurrentA: r.max_current_a,
        },
        i.soc ?? null,
      );
      if (fit.voltage_ok === true && fit.effective_kw != null)
        i.capabilityW = fit.effective_kw * 1000;
    }
    let estimate =
      Number(r.active_count) > 1
        ? { ...estimateTimeLeft({ ...i, status: '' }), reason: 'ambiguous_session' }
        : estimateTimeLeft(i);
    if (i.mode === 'amount_vnd')
      estimate = {
        ...estimate,
        fallback_reasons: [...estimate.fallback_reasons, 'canonical_cost_batch_unavailable'],
      };
    result.set(r.connector_id, estimate);
  }
  return result;
}
