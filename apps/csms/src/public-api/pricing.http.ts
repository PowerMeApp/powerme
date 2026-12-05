import type { IncomingMessage, RequestListener } from 'node:http';
import { parseSimulateBody } from '../operator-api/admin-pricing-simulator.js';
import {
  PRICING_TEMPLATES,
  templateBand,
  windowsFromTemplate,
} from '../sessions/pricing-templates.js';
import { priceUniformProfile, pricingSimulationResult } from '../sessions/pricing-simulation.js';
import { AuthError } from '../users/auth.js';

export const PUBLIC_PRICING_PATH = /^\/api\/public\/v1\/pricing(?:\/|\?|$)/;
const BASE = '/api/public/v1/pricing';
const BODY_LIMIT = 16 * 1024;
export const PRICING_METHODOLOGY = {
  version: 'powerme-pricing-v1',
  timezone: 'Asia/Ho_Chi_Minh',
  max_days: 7,
  assumptions: [
    'Điện năng được cấp đều trong khoảng thời gian đã nhập. Khi nhập công suất, E = P × t.',
    'Mọi khung giờ của bảng nghiên cứu được áp theo giờ Việt Nam để so sánh trên cùng một phiên.',
    'Giá và tỷ giá là ảnh chụp nghiên cứu có ghi nguồn, không tự cập nhật.',
    'Giá điện đầu vào và giá bán dịch vụ sạc có mục đích khác nhau. Đọc ghi chú từng bảng trước khi so sánh.',
  ],
  formulas: [
    {
      name: 'Điện năng mỗi khung',
      expression: 'Eᵢ = E × Δtᵢ / ΣΔtᵢ',
      detail: 'CSMS nội suy công tơ tại ranh giới khung giờ. Đơn vị lưu trữ là Wh.',
    },
    {
      name: 'Tiền điện',
      expression: 'Cđiện = round_half_up(Σ(Eᵢ[Wh] × pᵢ[₫/kWh]) / 1000)',
      detail:
        'Tổng làm tròn một lần đến đồng. Chênh lệch so với tổng các dòng đã làm tròn được hiển thị riêng.',
    },
    {
      name: 'Phí thời gian',
      expression: 'Cthời gian = round_half_up(t[phút] × pphút)',
      detail: 'Chỉ áp dụng với bảng có công bố phí theo phút.',
    },
    {
      name: 'Tổng giả lập',
      expression: 'C = Cđiện + Cthời gian',
      detail: 'Giữ nguyên phạm vi thuế và phụ phí được ghi trong nguồn của từng bảng.',
    },
  ],
  cost_model:
    'Giá vốn/kWh = giá điện đầu vào bình quân / hiệu suất + chi phí cố định quy năm / kWh bán mỗi năm + chi phí biến đổi/kWh. Giá đề xuất = giá vốn + lãi mục tiêu + λ × (giá điện khung − giá điện bình quân) / hiệu suất. λ = 0,5 là giả định nghiên cứu. Mô hình này giải thích cách xây dựng giá; kết quả so sánh dùng đơn giá đã công bố trong từng bảng.',
  references: [
    {
      name: 'Lịch khung giờ Việt Nam — Quyết định 963/QĐ-BCT',
      url: 'https://www.evn.com.vn/d/vi-VN/news/Quyet-dinh-so-963QD-BCT-ve-khung-gio-cao-diem-thap-diem-va-gio-binh-thuong-cua-he-thong-dien-quoc-gia--60-3569-507803',
    },
    {
      name: 'Biểu giá điện đầu vào — Quyết định 2892/QĐ-BCT',
      url: 'https://evn.com.vn/d/vi-VN/news/Quyet-dinh-so-2892QD-BCT-ngay-31102026-cua-Bo-Cong-Thuong-quy-dinh-ve-gia-ban-dien-60-3566-510199',
    },
    {
      name: 'Nghiên cứu chi phí trạm sạc nhanh — DOI 10.1016/j.adapen.2025.100257',
      url: 'https://doi.org/10.1016/j.adapen.2025.100257',
    },
    {
      name: 'Mã nguồn bộ tính giá CSMS',
      url: 'https://github.com/PowerMeApp/powerme/blob/main/apps/csms/src/sessions/pricing-core.ts',
    },
    {
      name: 'Dữ liệu biểu giá và ghi chú nghiên cứu',
      url: 'https://github.com/PowerMeApp/powerme/blob/main/apps/csms/src/sessions/pricing-templates.json',
    },
  ],
};

/** The public input boundary excludes all stored session and site references. */
export function simulatePublicPricing(body: Record<string, unknown>) {
  const { source, tariffs } = parseSimulateBody(body);
  if (
    source.kind !== 'profile' ||
    tariffs.some((t) => t.kind !== 'template') ||
    source.end.getTime() - source.start.getTime() > PRICING_METHODOLOGY.max_days * 86400000
  ) {
    throw new AuthError(400, 'invalid_input');
  }
  const { start, end, energyWh } = source;
  const results = tariffs.map((ref) => {
    if (ref.kind !== 'template') throw new AuthError(400, 'invalid_input');
    const priced = priceUniformProfile(
      start,
      end,
      energyWh,
      windowsFromTemplate(ref.template, start, end),
    );
    if (!priced) throw new AuthError(409, 'tariff_not_priceable');
    const info = new Map(
      priced.segments.map((s) => {
        const band = templateBand(ref.template, s.tariffId)!;
        return [s.tariffId, { label: band.label, price: band.price_per_kwh_vnd }];
      }),
    );
    return pricingSimulationResult(
      { kind: 'template', id: ref.template.id, name: ref.template.name },
      priced,
      start,
      end,
      info,
      BigInt(ref.template.per_minute_vnd ?? 0),
    );
  });
  return {
    source: {
      kind: 'profile',
      start: start.toISOString(),
      end: end.toISOString(),
      energy_wh: Number(energyWh),
    },
    results,
    methodology_version: PRICING_METHODOLOGY.version,
  };
}

async function readBody(req: IncomingMessage) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?\s*$/i.test(req.headers['content-type'] ?? ''))
    throw new AuthError(415, 'unsupported_media_type');
  if (Number(req.headers['content-length'] ?? 0) > BODY_LIMIT)
    throw new AuthError(413, 'payload_too_large');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new AuthError(413, 'payload_too_large');
    chunks.push(chunk);
  }
  try {
    const body: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    );
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new Error('object required');
    return body as Record<string, unknown>;
  } catch {
    throw new AuthError(400, 'invalid_input');
  }
}

export function createPublicPricingListener(trustProxy = false): RequestListener {
  // ponytail: rate counters are per CSMS process; use a shared limiter if CSMS gains replicas.
  const clients = new Map<string, { count: number; until: number }>();
  return async (req, res) => {
    const send = (status: number, body: unknown) => {
      if (res.writableEnded) return;
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify(body));
    };
    const deadline = setTimeout(() => {
      res.setHeader('Connection', 'close');
      send(408, { error: 'request_timeout' });
      req.resume();
    }, 5000);
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const method =
        url.pathname === BASE + '/templates'
          ? 'GET'
          : url.pathname === BASE + '/simulate'
            ? 'POST'
            : null;
      if (!method) return send(404, { error: 'not_found' });
      if (url.search) throw new AuthError(400, 'invalid_input');
      if (req.method !== method) {
        res.setHeader('Allow', method);
        return send(405, { error: 'method_not_allowed' });
      }
      const now = Date.now();
      for (const [key, value] of clients) if (value.until <= now) clients.delete(key);
      const ip =
        (trustProxy
          ? String(req.headers['x-forwarded-for'] ?? '')
              .split(',')
              .at(-1)
              ?.trim()
          : '') ||
        req.socket.remoteAddress ||
        'unknown';
      let bucket = clients.get(ip);
      if (!bucket) {
        if (clients.size >= 1024) {
          res.setHeader('Retry-After', '60');
          return send(429, { error: 'rate_limited' });
        }
        bucket = { count: 0, until: now + 60000 };
        clients.set(ip, bucket);
      }
      if (++bucket.count > 30) {
        res.setHeader('Retry-After', String(Math.ceil((bucket.until - now) / 1000)));
        return send(429, { error: 'rate_limited' });
      }
      if (method === 'GET')
        return send(200, { ...PRICING_TEMPLATES, methodology: PRICING_METHODOLOGY });
      return send(200, simulatePublicPricing(await readBody(req)));
    } catch (error) {
      if (res.headersSent) return;
      res.setHeader('Connection', 'close');
      req.resume();
      if (error instanceof AuthError) send(error.status, { error: error.code });
      else send(500, { error: 'internal_error' });
    } finally {
      clearTimeout(deadline);
    }
  };
}
