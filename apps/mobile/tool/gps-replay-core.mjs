const MESSAGES = {
  usage: 'Use --speed 1..5, --device emulator-NNNN, --dry-run or --help.',
  route: 'Route geometry or maneuver pacing is invalid; no replay started.',
  adb: 'ADB discovery failed. Check SDK/PATH and emulator access. No retry.',
  grpc_discovery:
    'No unique private gRPC runtime discovery matched the selected emulator. Restart/check that emulator; no provider request made.',
  grpc_auth:
    'Emulator gRPC authentication was rejected. Check its runtime discovery/auth configuration privately; no heading-zero fallback.',
  grpc_timeout: 'Emulator gRPC timed out; replay stopped. No retry.',
  grpc_protocol:
    'Emulator gRPC returned an unsupported or invalid response. No fallback or raw details logged.',
  grpc_unavailable:
    'Loopback emulator gRPC is unavailable. No heading-zero fallback; check the running emulator.',
  grpc_version:
    'GPS units are verified for emulator 35.6.11. This emulator version needs a separate receiver unit check before use.',
  grpc_passive:
    'Emulator passive GPS updates are disabled. This tool preserves that setting and cannot run with it disabled.',
  device:
    'Select one online Android emulator, or use --device emulator-NNNN. Physical devices are unsupported.',
  artifact:
    'Compiled CSMS adapter is missing/stale or cannot import. Prepare current dist and existing dependencies separately; this tool never builds CSMS.',
  key: 'VIETMAP_SEARCH_API_KEY is required. Run Node with --env-file=infra/.env.',
  provider:
    'The single Vietmap request failed; no retry. Check provider configuration/quota privately.',
  runtime: 'Node 24 or newer is required.',
  cancelled: 'Replay cancelled.',
  unexpected: 'Replay stopped unexpectedly. No raw error details are logged.',
};
export class ReplayError extends Error {
  constructor(code) {
    super(MESSAGES[code] ?? MESSAGES.unexpected);
    this.code = code;
  }
}
export function safeMessage(error) {
  return error instanceof ReplayError
    ? (MESSAGES[error.code] ?? MESSAGES.unexpected)
    : MESSAGES.unexpected;
}
const validNumber = (n) => typeof n === 'number' && Number.isFinite(n);
function requireRoute(ok) {
  if (!ok) throw new ReplayError('route');
}
function position(p) {
  requireRoute(
    Array.isArray(p) &&
      p.length === 2 &&
      p.every(validNumber) &&
      Math.abs(p[0]) <= 180 &&
      Math.abs(p[1]) <= 90,
  );
  return p;
}
export function parseOptions(args) {
  const options = { speed: 2, dryRun: false, help: false };
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (seen.has(flag)) throw new ReplayError('usage');
    seen.add(flag);
    if (flag === '--dry-run') options.dryRun = true;
    else if (flag === '--help') options.help = true;
    else if (flag === '--speed') options.speed = Number(args[++i]);
    else if (flag === '--device') options.device = args[++i];
    else throw new ReplayError('usage');
  }
  if (
    !validNumber(options.speed) ||
    options.speed < 1 ||
    options.speed > 5 ||
    (seen.has('--device') && !isEmulator(options.device))
  )
    throw new ReplayError('usage');
  return options;
}
function isEmulator(serial) {
  return (
    typeof serial === 'string' &&
    /^emulator-\d{4,5}$/.test(serial) &&
    Number(serial.slice(9)) <= 65534 &&
    Number(serial.slice(9)) % 2 === 0
  );
}
export function selectDevice(stdout, requested) {
  if (requested !== undefined && !isEmulator(requested)) throw new ReplayError('device');
  const devices = stdout
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 2 && parts[0] !== 'List' && !parts[0].startsWith('*'));
  if (requested) {
    if (
      devices.filter(([serial, state]) => serial === requested && state === 'device').length !== 1
    )
      throw new ReplayError('device');
    return requested;
  }
  const online = devices.filter(([, state]) => state === 'device');
  if (online.length !== 1 || !isEmulator(online[0][0])) throw new ReplayError('device');
  return online[0][0];
}
export function decodePolyline6(encoded, minPoints = 2) {
  requireRoute(typeof encoded === 'string' && encoded.length <= 240000);
  const points = [],
    pair = [0, 0];
  let components = 0,
    value = 0,
    shift = 0;
  for (const char of encoded) {
    const chunk = char.charCodeAt(0) - 63;
    requireRoute(chunk >= 0 && chunk <= 63 && shift <= 25);
    value += (chunk & 31) * 2 ** shift;
    if (chunk >= 32) {
      shift += 5;
      continue;
    }
    const axis = components++ % 2;
    pair[axis] += value % 2 ? -Math.floor(value / 2) - 1 : Math.floor(value / 2);
    requireRoute(Math.abs(pair[axis]) <= (axis === 0 ? 90 : 180) * 1e6);
    if (axis === 1) points.push([pair[1] / 1e6, pair[0] / 1e6]);
    value = 0;
    shift = 0;
  }
  requireRoute(
    shift === 0 && components % 2 === 0 && points.length >= minPoints && points.length <= 20000,
  );
  return points;
}
const rad = (value) => (value * Math.PI) / 180;
export function distance(a, b) {
  position(a);
  position(b);
  const h =
    Math.sin(rad(b[1] - a[1]) / 2) ** 2 +
    Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(rad(b[0] - a[0]) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearing(a, b) {
  position(a);
  position(b);
  const d = rad(b[0] - a[0]),
    x = Math.sin(d) * Math.cos(rad(b[1]));
  const y =
    Math.cos(rad(a[1])) * Math.sin(rad(b[1])) -
    Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(d);
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
}
function project(point, points, cumulative, minimum) {
  position(point);
  let best;
  for (let i = 1; i < points.length; i++) {
    const length = cumulative[i] - cumulative[i - 1];
    if (!length || cumulative[i] < minimum) continue;
    const a = points[i - 1],
      b = points[i],
      scale = Math.cos(rad(point[1]));
    const dx = (b[0] - a[0]) * scale,
      dy = b[1] - a[1];
    const fraction = Math.max(
      Math.max(0, (minimum - cumulative[i - 1]) / length),
      Math.min(1, ((point[0] - a[0]) * scale * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy)),
    );
    const projected = [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
    const offset = distance(point, projected),
      along = cumulative[i - 1] + length * fraction;
    if (!best || offset < best.offset - 0.01) best = { offset, along };
  }
  requireRoute(best && best.offset <= 25);
  return best.along;
}
const baseline = (metres, seconds, fallback) =>
  seconds > 0 && metres > 0 ? Math.max(1, Math.min(13.89, metres / seconds)) : fallback;
export function prepareRoute(data) {
  const route = data?.routes?.[0];
  requireRoute(
    route &&
      validNumber(route.distance) &&
      route.distance >= 0 &&
      validNumber(route.duration) &&
      route.duration >= 0,
  );
  const points = decodePolyline6(route.geometry),
    cumulative = [0];
  for (let i = 1; i < points.length; i++)
    cumulative.push(cumulative[i - 1] + distance(points[i - 1], points[i]));
  const total = cumulative.at(-1);
  requireRoute(total > 0.1 && total <= 100000 && route.legs?.length === 1);
  const steps = route.legs[0]?.steps;
  requireRoute(Array.isArray(steps) && steps.length > 0 && steps.length <= 2000);
  const fallback = baseline(route.distance, route.duration, 8.333);
  const sections = [],
    turns = [];
  let minimum = 0;
  for (const step of steps) {
    requireRoute(
      validNumber(step.distance) &&
        step.distance >= 0 &&
        validNumber(step.duration) &&
        step.duration >= 0 &&
        typeof step.maneuver?.type === 'string',
    );
    const along = project(step.maneuver.location, points, cumulative, minimum);
    minimum = along;
    sections.push({ start: along, speed: baseline(step.distance, step.duration, fallback) });
    if (!['depart', 'notification', 'new name'].includes(step.maneuver.type)) turns.push(along);
  }
  requireRoute(sections[0].start <= 25);
  sections[0].start = 0;
  const boundaries = [
    ...new Set([
      0,
      total,
      ...sections.map((s) => s.start),
      ...turns.map((s) => Math.max(0, s - 80)),
    ]),
  ].sort((a, b) => a - b);
  return { points, cumulative, total, sections, turns, boundaries };
}
export function speedAt(route, along, multiplier = 2) {
  if (!validNumber(multiplier) || multiplier < 1 || multiplier > 5) throw new ReplayError('usage');
  const section = route.sections.findLast((item) => item.start <= along) ?? route.sections[0];
  const slow = route.turns.some((turn) => turn > along + 1e-7 && turn - along <= 80 + 1e-7);
  return Math.min(22.22, section.speed * (slow ? 1 : multiplier));
}
export function advance(route, along, seconds, multiplier) {
  requireRoute(
    validNumber(seconds) &&
      seconds >= 0 &&
      validNumber(along) &&
      along >= 0 &&
      along <= route.total,
  );
  while (seconds > 1e-9 && along < route.total) {
    const next = route.boundaries.find((boundary) => boundary > along + 1e-7) ?? route.total;
    const speed = speedAt(route, along, multiplier),
      travelTime = (next - along) / speed;
    if (travelTime > seconds) return along + seconds * speed;
    along = next;
    seconds -= travelTime;
  }
  return along;
}
export function sampleAt(route, along) {
  along = Math.max(0, Math.min(route.total, along));
  let i = route.cumulative.findIndex((end, index) => index > 0 && end > along);
  if (i < 0) i = route.points.length - 1;
  while (i > 1 && route.cumulative[i] === route.cumulative[i - 1]) i--;
  const a = route.points[i - 1],
    b = route.points[i];
  const length = route.cumulative[i] - route.cumulative[i - 1];
  const fraction = length ? (along - route.cumulative[i - 1]) / length : 0;
  return {
    point: [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction],
    heading: bearing(a, b),
  };
}
export function estimateSeconds(route, multiplier) {
  return route.boundaries
    .slice(1)
    .reduce(
      (sum, end, i) =>
        sum + (end - route.boundaries[i]) / speedAt(route, route.boundaries[i], multiplier),
      0,
    );
}
function nmeaCoordinate(value, latitude) {
  const minutes = Math.round(Math.abs(value) * 60 * 1e5) / 1e5;
  const degrees = Math.floor(minutes / 60);
  return (
    String(degrees).padStart(latitude ? 2 : 3, '0') +
    (minutes - degrees * 60).toFixed(5).padStart(8, '0')
  );
}
export function rmc(point, metresPerSecond, heading, utc = new Date()) {
  position(point);
  requireRoute(
    validNumber(metresPerSecond) &&
      metresPerSecond >= 0 &&
      validNumber(heading) &&
      utc instanceof Date &&
      Number.isFinite(utc.getTime()),
  );
  // RMC is an internal checked envelope; live GPS uses protobuf, never RMC injection.
  const iso = utc.toISOString(),
    time = iso.slice(11, 19).replaceAll(':', ''),
    day = iso.slice(8, 10) + iso.slice(5, 7) + iso.slice(2, 4);
  const course = (((heading % 360) + 360) % 360).toFixed(2);
  const body = `GPRMC,${time},A,${nmeaCoordinate(point[1], true)},${point[1] < 0 ? 'S' : 'N'},${nmeaCoordinate(point[0], false)},${point[0] < 0 ? 'W' : 'E'},${(metresPerSecond / (1852 / 3600)).toFixed(3)},${Number(course) % 360},${day},0.0,E`;
  const checksum = [...body]
    .reduce((value, char) => value ^ char.charCodeAt(0), 0)
    .toString(16)
    .toUpperCase()
    .padStart(2, '0');
  return `$${body}*${checksum}`;
}
export class ReplayControls {
  paused = true;
  cancelled = false;
  revision = 0;
  toggle() {
    this.paused = !this.paused;
    this.revision++;
  }
  cancel() {
    this.cancelled = true;
    this.revision++;
  }
}
export async function runReplay(
  route,
  {
    write,
    controls,
    speed = 2,
    now = () => performance.now(),
    wallNow = () => new Date(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    tickMs = 500,
    holdMs = 3000,
  },
) {
  let along = 0,
    last = now(),
    revision = controls.revision,
    arrivedAt,
    attempted = false;
  try {
    while (!controls.cancelled) {
      const current = now();
      if (!controls.paused && controls.revision === revision)
        along = advance(route, along, Math.min(tickMs, Math.max(0, current - last)) / 1000, speed);
      revision = controls.revision;
      if (along >= route.total) arrivedAt ??= current;
      const sample = sampleAt(route, along);
      attempted = true;
      await write(
        rmc(
          sample.point,
          controls.paused || arrivedAt !== undefined ? 0 : speedAt(route, along, speed),
          sample.heading,
          wallNow(),
        ),
      );
      // Ignore ADB latency and pause transitions instead of catching up with GPS jumps.
      last = now();
      if (arrivedAt !== undefined && last - arrivedAt >= holdMs) break;
      if (!controls.cancelled) await sleep(tickMs);
    }
    return { arrived: arrivedAt !== undefined, distance: along };
  } finally {
    if (attempted) {
      const sample = sampleAt(route, along);
      await write(rmc(sample.point, 0, sample.heading, wallNow()));
    }
  }
}
// Synthetic tool-test route only; never used by the app or live replay.
export const TOOL_FIXTURE = {
  routes: [
    {
      distance: 222.39,
      duration: 28,
      geometry: '???o}@o}@?',
      legs: [
        {
          steps: [
            { distance: 111.195, duration: 14, maneuver: { type: 'depart', location: [0, 0] } },
            { distance: 111.195, duration: 14, maneuver: { type: 'turn', location: [0.001, 0] } },
            { distance: 0, duration: 0, maneuver: { type: 'arrive', location: [0.001, 0.001] } },
          ],
        },
      ],
    },
  ],
};

function parseRmcFix(sentence) {
  const match =
    typeof sentence === 'string' &&
    sentence.length <= 256 &&
    /^\$(GPRMC,[^\r\n*]+)\*([0-9A-F]{2})$/.exec(sentence);
  requireRoute(
    match &&
      [...match[1]].reduce((sum, char) => sum ^ char.charCodeAt(0), 0) === parseInt(match[2], 16),
  );
  const fields = match[1].split(',');
  requireRoute(fields.length === 12 && /^\d{6}$/.test(fields[1]) && fields[2] === 'A');
  const coordinate = (value, hemisphere, latitude) => {
    requireRoute(
      (latitude ? /^\d{4}\.\d{5}$/ : /^\d{5}\.\d{5}$/).test(value) &&
        (latitude ? ['N', 'S'] : ['E', 'W']).includes(hemisphere),
    );
    const degrees = Math.floor(Number(value) / 100),
      minutes = Number(value) - degrees * 100;
    requireRoute(minutes < 60);
    return (degrees + minutes / 60) * (['S', 'W'].includes(hemisphere) ? -1 : 1);
  };
  const point = position([
    coordinate(fields[5], fields[6], false),
    coordinate(fields[3], fields[4], true),
  ]);
  requireRoute(
    /^\d+\.\d{3}$/.test(fields[7]) && validNumber(Number(fields[7])) && Number(fields[7]) >= 0,
  );
  requireRoute(validNumber(Number(fields[8])) && Number(fields[8]) >= 0 && Number(fields[8]) < 360);
  return {
    latitude: point[1],
    longitude: point[0],
    speedKnots: Number(fields[7]),
    bearing: Number(fields[8]),
  };
}

export function encodeGpsState(sentence) {
  const fix = parseRmcFix(sentence),
    chunks = [Buffer.from([8, 1])];
  // Emulator 35.6.11 forwards this speed unchanged to gpsSendLoc, which expects knots.
  for (const [field, value] of [
    [2, fix.latitude],
    [3, fix.longitude],
    [4, fix.speedKnots],
    [5, fix.bearing],
    [6, 0],
  ]) {
    const bytes = Buffer.alloc(9);
    bytes[0] = (field << 3) | 1;
    bytes.writeDoubleLE(value, 1);
    chunks.push(bytes);
  }
  chunks.push(Buffer.from([56, 8]));
  return Buffer.concat(chunks);
}
export function decodeGpsState(payload) {
  if (!Buffer.isBuffer(payload) || payload.length > 1024) throw new ReplayError('grpc_protocol');
  const values = {};
  let index = 0;
  while (index < payload.length) {
    const tag = payload[index++],
      field = tag >> 3,
      wire = tag & 7;
    if (Object.hasOwn(values, field)) throw new ReplayError('grpc_protocol');
    if (field >= 2 && field <= 6 && wire === 1 && index + 8 <= payload.length) {
      values[field] = payload.readDoubleLE(index);
      index += 8;
    } else if (
      (field === 1 || field === 7) &&
      wire === 0 &&
      index < payload.length &&
      payload[index] < 128
    )
      values[field] = payload[index++];
    else throw new ReplayError('grpc_protocol');
  }
  const state = {
    passiveUpdate: Boolean(values[1] ?? 0),
    latitude: values[2] ?? 0,
    longitude: values[3] ?? 0,
    speedKnots: values[4] ?? 0,
    bearing: values[5] ?? 0,
  };
  if (
    ![state.latitude, state.longitude, state.speedKnots, state.bearing, values[6] ?? 0].every(
      validNumber,
    ) ||
    Math.abs(state.latitude) > 90 ||
    Math.abs(state.longitude) > 180 ||
    state.speedKnots < 0 ||
    state.speedKnots > 1000 ||
    state.bearing < 0 ||
    state.bearing >= 360 ||
    (values[1] ?? 0) > 1 ||
    (values[7] ?? 0) > 12
  )
    throw new ReplayError('grpc_protocol');
  return state;
}
export function parseEmulatorDiscovery(text, serial) {
  if (typeof text !== 'string' || text.length > 65536 || !isEmulator(serial))
    throw new ReplayError('grpc_discovery');
  const entries = new Map();
  for (const line of text.split(/\r?\n/)) {
    const split = line.indexOf('=');
    if (split < 1 || /^\s*[#;]/.test(line)) continue;
    const key = line.slice(0, split).trim();
    if (entries.has(key)) throw new ReplayError('grpc_discovery');
    entries.set(key, line.slice(split + 1).trim());
  }
  if (entries.get('port.serial') !== serial.slice(9)) return undefined;
  const port = entries.get('grpc.port'),
    token = entries.get('grpc.token');
  if (
    !/^\d{1,5}$/.test(port ?? '') ||
    Number(port) < 1 ||
    Number(port) > 65535 ||
    !token ||
    token.length > 8192 ||
    !/^[\x21-\x7E]+$/.test(token)
  )
    throw new ReplayError('grpc_discovery');
  if (!/^35\.6\.11\./.test(entries.get('emulator.version') ?? ''))
    throw new ReplayError('grpc_version');
  return { port: Number(port), token };
}
