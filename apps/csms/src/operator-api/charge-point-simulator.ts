import { MAX_CONNECTORS_PER_CP, isConnectorNo } from '../stations/connector-policy.js';
/**
 * QA-13 — "Nối bằng simulator" ngay sau onboarding (màn 19), CHỈ khi môi trường có simulator:
 *   POST /api/operator/v1/charge-points/{id}/simulator   operator_staff   body {password}
 * QA-16 — announcePendingToSimulator(): onboard xong thì simulator tự hiện trụ "Chờ kích hoạt" (không
 * gửi mật khẩu). Route QA-13 vẫn giữ vì dashboard trên main còn dùng; simulator coi nó là kích hoạt.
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
import { inScope, type Principal } from '../users/roles-guard.js';

const ROUTE = /^\/api\/operator\/v1\/charge-points\/([1-9][0-9]{0,18})\/simulator$/;
const TIMEOUT_MS = 5000;
// QA-16: báo "chờ kích hoạt" nằm trên đường trả kết quả onboard → chờ ngắn hơn.
const PENDING_TIMEOUT_MS = 3000;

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
  site_id: string | null;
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
  const sorted = [...connectors].sort((a, b) => a.connector_no - b.connector_no);
  if (
    !sorted.length ||
    sorted.length > MAX_CONNECTORS_PER_CP ||
    sorted.some((c) => !isConnectorNo(c.connector_no)) ||
    new Set(sorted.map((c) => c.connector_no)).size !== sorted.length
  )
    throw new Error('invalid simulator connectors');
  const ac = sorted.length > 0 && sorted.every((c) => c.connector_type === 'type2');
  const gunMax = sorted.map((c) => (c.max_power_kw === null ? NaN : Number(c.max_power_kw)));
  const rated =
    ratedKw && ratedKw > 0
      ? ratedKw
      : Math.max(...gunMax.filter((n) => n > 0), 0) || (ac ? 22 : 120);
  const guns = gunMax.map((n) => kw(n > 0 ? Math.min(n, 9999) : rated));
  const kinds = new Set(sorted.map((c) => c.connector_type));
  if (
    kinds.size > 1 ||
    sorted.some((c) => !['ccs2', 'type2'].includes(c.connector_type)) ||
    sorted.some((c, i) => c.connector_no !== i + 1)
  )
    return JSON.stringify({
      kind: ac ? 'ac' : 'dc',
      ratedKw: Number(kw(Math.min(rated, 9999))),
      guns: sorted.map((c, i) => ({
        id: c.connector_no,
        type: c.connector_type,
        maxKw: Number(guns[i]),
        kind: c.connector_type === 'type2' ? 'ac' : 'dc',
        reportsSoc: c.connector_type !== 'type2',
      })),
    });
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
              st.operator_id::text AS operator_id,st.id::text AS site_id,st.site_name,st.address
         FROM charge_points cp LEFT JOIN sites st ON st.id=cp.site_id
        WHERE cp.id=$1`,
      [chargePointId],
    )
  ).rows[0];
  // Trụ của Operator khác (T246: hay trạm không được gán) hay không tồn tại: cùng 404 (không lộ trụ người khác).
  if (
    !row ||
    !principal.operatorId ||
    row.operator_id !== principal.operatorId ||
    !inScope(principal, row.site_id)
  )
    throw new AuthError(404, 'not_found');
  if (!['awaiting_connection', 'in_service'].includes(row.lifecycle))
    return {
      status: 409,
      body: { error: 'invalid_lifecycle', detail: 'Trụ chưa được đưa vào vận hành' },
    };
  if (!row.hash || !(await verifyChargePointPassword(password, row.hash)))
    return { status: 403, body: { error: 'wrong_password', detail: 'Mật khẩu trụ không khớp' } };

  const station = await stationInfo(db, chargePointId, row);

  let res: Response;
  try {
    res = await fetchImpl(`${base}/api/stations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...station, password }),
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
  return { status: 200, body: { identity: row.serial_number, spec: station.spec } };
}

type StationRow = Pick<
  Row,
  'serial_number' | 'display_code' | 'rated_power_kw' | 'site_name' | 'address'
>;
interface StationInfo {
  username: string;
  spec: string;
  /** QA-17: mã model trong danh mục (BootNotification.chargePointModel) và dòng máy để vẽ (D1 / YJ-EU). */
  model?: string;
  series?: string;
  code?: string;
  name?: string;
  address?: string;
}

/** Thông tin trụ gửi simulator (KHÔNG có mật khẩu): identity, cấu hình phần cứng từ DB, tên, mã, địa chỉ. */
async function stationInfo(db: Db, chargePointId: string, row: StationRow): Promise<StationInfo> {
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
  const jsonSpec = spec.startsWith('{')
    ? (JSON.parse(spec) as { kind: string; ratedKw: number })
    : null;
  const kind = (jsonSpec?.kind ?? (spec.startsWith('ac') ? 'ac' : 'dc')).toUpperCase();
  const rated = jsonSpec?.ratedKw ?? /^(?:ac|dc)([\d.]+):/.exec(spec)![1];
  const model = (
    await db.$client.query<{ code: string; series: string }>(
      `SELECT m.code,m.series FROM charge_points cp JOIN charge_point_models m ON m.id=cp.model_id
        WHERE cp.id=$1`,
      [chargePointId],
    )
  ).rows[0];
  return {
    username: row.serial_number,
    spec,
    ...(model ? { model: model.code, series: model.series } : {}),
    ...(row.display_code ? { code: row.display_code } : {}),
    ...(row.site_name ? { name: `${row.site_name} · ${kind} ${rated} kW` } : {}),
    ...(row.address ? { address: row.address } : {}),
  };
}

/**
 * QA-16 — onboard xong (màn 19) thì báo simulator có trụ "chờ kích hoạt": simulator hiện trụ nhưng
 * CHƯA nối; người demo nhập mật khẩu ở trang trụ rồi bấm Kích hoạt (vai kỹ thuật viên nhập vào trụ
 * thật). CSMS KHÔNG gửi mật khẩu — mật khẩu chỉ đi từ dashboard → người → trụ, như ngoài đời.
 *
 * Không bao giờ ném lỗi và không làm hỏng onboarding: không có SIMULATOR_HMI_URL (production) → false
 * mà không gọi gì; simulator không trả lời trong 3 s / trả lỗi → false (onboard vẫn 201).
 */
export async function announcePendingToSimulator(
  db: Db,
  chargePointId: string,
  base: string | null = simulatorHmiUrl(),
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!base) return false;
  try {
    const row = (
      await db.$client.query<StationRow>(
        `SELECT cp.serial_number,cp.display_code,cp.rated_power_kw::text AS rated_power_kw,
                st.site_name,st.address
           FROM charge_points cp LEFT JOIN sites st ON st.id=cp.site_id
          WHERE cp.id=$1`,
        [chargePointId],
      )
    ).rows[0];
    if (!row) return false;
    const res = await fetchImpl(`${base}/api/stations/pending`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(await stationInfo(db, chargePointId, row)),
      signal: AbortSignal.timeout(PENDING_TIMEOUT_MS),
    });
    return res.status === 200 || res.status === 201;
  } catch {
    return false;
  }
}
