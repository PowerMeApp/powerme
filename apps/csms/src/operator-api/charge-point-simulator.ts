/**
 * QA-13 — "Nối bằng simulator" ngay sau onboarding (màn 19), CHỈ khi môi trường có simulator:
 *   POST /api/operator/v1/charge-points/{id}/simulator   operator_staff   body {password}
 *
 * VÌ SAO: trên staging không có trụ thật. Sau onboard, dashboard hiện mật khẩu trụ MỘT lần; trước
 * đây người demo phải chép ba ô sang trang tổng HMI (QA-12). Route này làm thay bước "kỹ thuật viên
 * nhập vào trụ": CSMS gửi identity + mật khẩu + cấu hình phần cứng (lấy từ DB) sang simulator HMI
 * trong mạng nội bộ (`SIMULATOR_HMI_URL`, vd. http://simulator:8100), simulator nối OCPP như trụ thật.
 *
 * AN TOÀN
 *   - Không đặt SIMULATOR_HMI_URL (production) → 404 not_found, như route không tồn tại.
 *   - Trụ phải thuộc Operator của token (DB, ADR-0018) và đang awaiting_connection / in_service.
 *   - Mật khẩu phải khớp bản băm đã lưu (cùng hàm với OCPP Basic Auth) → không ai dùng route này
 *     để gắn mật khẩu khác cho trụ; CSMS không lưu thêm gì, không log mật khẩu.
 *   - URL simulator chỉ từ env (không từ body), timeout 5 s.
 */
import type { Db } from '../db/db.module.js';
import { verifyChargePointPassword } from '../stations/charge-point-credential.js';
import { AuthError } from '../users/auth.js';
import type { Principal } from '../users/roles-guard.js';

const ROUTE = /^\/api\/operator\/v1\/charge-points\/([1-9][0-9]{0,18})\/simulator$/;
const TIMEOUT_MS = 5000;

/** Simulator HMI base URL (http/https, không có đường dẫn) hoặc null khi môi trường không có. */
export function simulatorHmiUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.SIMULATOR_HMI_URL?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function matchSimulatorRoute(pathname: string): { chargePointId: string } | null {
  const m = ROUTE.exec(pathname);
  return m ? { chargePointId: m[1]! } : null;
}

interface Row {
  serial_number: string;
  display_code: string | null;
  lifecycle: string;
  hash: string | null;
  rated_power_kw: string | null;
  operator_id: string | null;
  site_name: string | null;
  address: string | null;
}
interface ConnectorRow {
  connector_no: number;
  connector_type: string;
  max_power_kw: string | null;
}

const kw = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Cấu hình phần cứng cho simulator ("<ac|dc><kW trụ>:<kW súng 1>[/<kW súng 2>]", QA-11) từ DB:
 * mọi súng type2 → AC, còn lại DC; súng không khai công suất → bằng công suất trụ.
 */
export function simulatorSpec(ratedKw: number | null, connectors: ConnectorRow[]): string {
  const sorted = [...connectors].sort((a, b) => a.connector_no - b.connector_no).slice(0, 2);
  const ac = sorted.length > 0 && sorted.every((c) => c.connector_type === 'type2');
  const gunMax = sorted.map((c) => (c.max_power_kw === null ? NaN : Number(c.max_power_kw)));
  const rated =
    ratedKw && ratedKw > 0
      ? ratedKw
      : Math.max(...gunMax.filter((n) => n > 0), 0) || (ac ? 22 : 120);
  const guns = gunMax.map((n) => kw(n > 0 ? Math.min(n, 9999) : rated));
  return `${ac ? 'ac' : 'dc'}${kw(Math.min(rated, 9999))}:${guns.join('/')}`;
}

export interface SimulatorRouteResult {
  status: number;
  body: unknown;
}

export async function runSimulatorRoute(
  chargePointId: string,
  principal: Principal,
  db: Db,
  body: Record<string, unknown> | undefined,
  base: string | null = simulatorHmiUrl(),
  fetchImpl: typeof fetch = fetch,
): Promise<SimulatorRouteResult> {
  if (!base) throw new AuthError(404, 'not_found');
  const keys = Object.keys(body ?? {});
  const password = body?.password;
  if (
    keys.length !== 1 ||
    keys[0] !== 'password' ||
    typeof password !== 'string' ||
    password.length < 1 ||
    password.length > 128
  )
    throw new AuthError(400, 'invalid_input');

  const row = (
    await db.$client.query<Row>(
      `SELECT cp.serial_number,cp.display_code,cp.lifecycle::text AS lifecycle,
              cp.basic_auth_password_hash AS hash,cp.rated_power_kw::text AS rated_power_kw,
              st.operator_id::text AS operator_id,st.site_name,st.address
         FROM charge_points cp LEFT JOIN sites st ON st.id=cp.site_id
        WHERE cp.id=$1`,
      [chargePointId],
    )
  ).rows[0];
  // Trụ của Operator khác hay không tồn tại: cùng 404 (không lộ trụ người khác).
  if (!row || !principal.operatorId || row.operator_id !== principal.operatorId)
    throw new AuthError(404, 'not_found');
  if (!['awaiting_connection', 'in_service'].includes(row.lifecycle))
    return {
      status: 409,
      body: { error: 'invalid_lifecycle', detail: 'Trụ chưa được đưa vào vận hành' },
    };
  if (!row.hash || !(await verifyChargePointPassword(password, row.hash)))
    return { status: 403, body: { error: 'wrong_password', detail: 'Mật khẩu trụ không khớp' } };

  const connectors = (
    await db.$client.query<ConnectorRow>(
      `SELECT connector_no,connector_type::text AS connector_type,max_power_kw::text AS max_power_kw
         FROM connectors WHERE charge_point_id=$1 ORDER BY connector_no`,
      [chargePointId],
    )
  ).rows;
  const spec = simulatorSpec(
    row.rated_power_kw === null ? null : Number(row.rated_power_kw),
    connectors,
  );
  const kind = spec.startsWith('ac') ? 'AC' : 'DC';
  const rated = /^(?:ac|dc)([\d.]+):/.exec(spec)![1];

  let res: Response;
  try {
    res = await fetchImpl(`${base}/api/stations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: row.serial_number,
        password,
        spec,
        code: row.display_code ?? undefined,
        name: row.site_name ? `${row.site_name} · ${kind} ${rated} kW` : undefined,
        address: row.address ?? undefined,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return {
      status: 502,
      body: { error: 'simulator_unreachable', detail: 'Không gọi được simulator HMI' },
    };
  }
  if (res.status === 409)
    return {
      status: 409,
      body: { error: 'already_in_simulator', detail: 'Trụ đã chạy trong simulator' },
    };
  if (res.status !== 201)
    return {
      status: 502,
      body: { error: 'simulator_error', detail: `Simulator trả HTTP ${res.status}` },
    };
  return { status: 200, body: { identity: row.serial_number, spec } };
}
