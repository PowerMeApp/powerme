import { execFile } from 'node:child_process';
import { readFile, readdir, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { connect as connectHttp2 } from 'node:http2';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import {
  ReplayError,
  safeMessage,
  encodeGpsState,
  decodeGpsState,
  parseEmulatorDiscovery,
  parseOptions,
  selectDevice,
  prepareRoute,
  distance,
  estimateSeconds,
  ReplayControls,
  runReplay,
  TOOL_FIXTURE,
} from './gps-replay-core.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const FROM = Object.freeze([106.8009, 10.8752]);
export const TO = Object.freeze([106.801, 10.866]);
const exec = promisify(execFile);
export async function adbCommand(adb, args) {
  try {
    const { stdout } = await exec(adb, args, {
      shell: false,
      windowsHide: true,
      timeout: 4000,
      maxBuffer: 256 * 1024,
    });
    if (/\bKO:/.test(stdout)) throw new ReplayError('adb');
    return stdout;
  } catch {
    throw new ReplayError('adb');
  }
}
export async function connectAdb(
  requested,
  { root = ROOT, env = process.env, command = adbCommand } = {},
) {
  const executable = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const candidates = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT]
    .filter(Boolean)
    .map((sdk) => join(sdk, 'platform-tools', executable));
  try {
    const properties = await readFile(join(root, 'apps/mobile/android/local.properties'), 'utf8');
    const sdk = /^sdk\.dir\s*=\s*(.+?)\s*$/m.exec(properties)?.[1]?.replace(/\\([\\:= ])/g, '$1');
    if (sdk) candidates.push(join(sdk, 'platform-tools', executable));
  } catch {
    /* PATH remains available when local.properties is absent. */
  }
  candidates.push(executable);
  let adb;
  for (const candidate of [...new Set(candidates)]) {
    try {
      if (candidate !== executable) await access(candidate);
      await command(candidate, ['version']);
      adb = candidate;
      break;
    } catch {
      /* Try the next existing SDK/PATH candidate. */
    }
  }
  if (!adb) throw new ReplayError('adb');
  const serial = selectDevice(await command(adb, ['devices', '-l']), requested);
  return { serial };
}
export async function loadAdapter(root = ROOT) {
  try {
    const require = createRequire(join(root, 'package.json'));
    const ts = require('typescript');
    const normalize = (text) =>
      text
        .replaceAll('\r\n', '\n')
        .replace(/\/\/# sourceMappingURL=.*\n?$/, '')
        .trim();
    for (const name of ['vietmap-navigation', 'vietmap', 'driver-auth']) {
      const source = await readFile(join(root, `apps/csms/src/driver/${name}.ts`), 'utf8');
      const compiled = await readFile(join(root, `apps/csms/dist/driver/${name}.js`), 'utf8');
      // Compare emitted bytes in RAM; never write or rebuild backend artifacts.
      const emitted = ts.transpileModule(source, {
        fileName: `${name}.ts`,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          esModuleInterop: true,
          experimentalDecorators: true,
          emitDecoratorMetadata: true,
          sourceMap: true,
        },
      }).outputText;
      if (normalize(emitted) !== normalize(compiled)) throw new ReplayError('artifact');
    }
    const adapter = await import(
      pathToFileURL(join(root, 'apps/csms/dist/driver/vietmap-navigation.js')).href
    );
    if (
      typeof adapter.VietmapNavigation !== 'function' ||
      typeof adapter.navigationRequest !== 'function'
    )
      throw new ReplayError('artifact');
    return adapter;
  } catch {
    throw new ReplayError('artifact');
  }
}
export async function fetchSeedRoute(adapter, key, signal) {
  if (!key?.trim()) throw new ReplayError('key');
  if (signal?.aborted) throw new ReplayError('cancelled');
  try {
    const input = adapter.navigationRequest(
      `${FROM.join(',')};${TO.join(',')}.json`,
      new URLSearchParams('alternatives=false&language=vi&voice_units=metric'),
      { latitude: TO[1], longitude: TO[0] },
    );
    const payload = await new adapter.VietmapNavigation(key).route(input, signal);
    const route = prepareRoute(payload);
    if (distance(route.points[0], FROM) > 150 || distance(route.points.at(-1), TO) > 150)
      throw new ReplayError('route');
    return route;
  } catch (error) {
    if (signal?.aborted) throw new ReplayError('cancelled');
    if (error instanceof ReplayError) throw error;
    throw new ReplayError('provider');
  }
}
function listen(controls, abort, log) {
  const stop = () => {
    controls.cancel();
    abort.abort();
  };
  process.on('SIGINT', stop);
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
  });
  rl.on('line', () => {
    if (!controls.cancelled) {
      controls.toggle();
      log(
        controls.paused
          ? 'Paused: holding fresh zero-speed GPS.'
          : 'Playing. Enter pauses; Ctrl+C stops.',
      );
    }
  });
  rl.on('SIGINT', stop);
  rl.on('close', stop);
  return () => {
    process.off('SIGINT', stop);
    rl.close();
  };
}
const USAGE =
  'From repo root (Node 24):\n  node --env-file=infra/.env apps/mobile/tool/replay-nvhsv-metro.mjs --speed 2\n  node apps/mobile/tool/replay-nvhsv-metro.mjs --dry-run\nOptional: --device emulator-5554. Enter starts/pauses/resumes; Ctrl+C stops.';
export async function main(args = process.argv.slice(2), deps = {}) {
  const options = parseOptions(args),
    log = deps.log ?? console.log;
  if (options.help) {
    log(USAGE);
    return;
  }
  if (Number(process.versions.node.split('.')[0]) < 24) throw new ReplayError('runtime');
  if (options.dryRun) {
    const route = prepareRoute(TOOL_FIXTURE);
    log(
      `TOOL TEST ONLY: inline synthetic polyline6 validated, ${Math.round(route.total)} m, ${route.points.length} vertices; estimated ${Math.ceil(estimateSeconds(route, options.speed))} s moving at ${options.speed}x, 1x in the 80 m before turns/arrival (+3 s endpoint hold). No API, credentials, adapter or ADB used.`,
    );
    return;
  }
  const controls = new ReplayControls(),
    abort = new AbortController();
  const cleanup = (deps.listen ?? listen)(controls, abort, log);
  let gps;
  try {
    const adb = await (deps.connectAdb ?? connectAdb)(options.device);
    if (controls.cancelled) throw new ReplayError('cancelled');
    gps = await (deps.connectGps ?? connectGps)(adb.serial);
    const adapter = await (deps.loadAdapter ?? loadAdapter)();
    const key = (deps.env ?? process.env).VIETMAP_SEARCH_API_KEY;
    if (!key?.trim()) throw new ReplayError('key');
    if (controls.cancelled) throw new ReplayError('cancelled');
    log(
      'GPS transport: authenticated loopback gRPC; host position, speed and bearing update together. Emulator 35.6.11 speed uses knots.',
    );
    log(`Emulator ${adb.serial} validated. Making ONE Vietmap helper request; no retry.`);
    const route = await fetchSeedRoute(adapter, key, abort.signal);
    log(
      `Road route validated: ${Math.round(route.total)} m / ${route.points.length} vertices. Estimated moving time ${Math.ceil(estimateSeconds(route, options.speed))} s at up to ${options.speed}x; 1x within 80 m before maneuvers/arrival. RPC latency may extend it.`,
    );
    if (controls.cancelled || abort.signal.aborted) throw new ReplayError('cancelled');
    // Early Enter during preflight must not start movement before the origin hold.
    controls.paused = true;
    controls.revision++;
    log(
      'Sending zero-speed road-origin fixes. Verify the emulator receiver position, start Navigation in the app, then press Enter here. Enter toggles pause/resume; Ctrl+C stops. Voice and phone clock are unchanged.',
    );
    const result = await (deps.runReplay ?? runReplay)(route, {
      controls,
      speed: options.speed,
      write: gps.write,
    });
    log(
      result.arrived
        ? 'Endpoint zero-speed fixes sent; replay finished. No QR/charging action.'
        : 'Last-position zero-speed fix sent; replay stopped.',
    );
    return result;
  } finally {
    gps?.close();
    cleanup();
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(safeMessage(error));
    process.exitCode = error instanceof ReplayError && error.code === 'cancelled' ? 130 : 1;
  });
}

export async function discoverEmulator(
  serial,
  { directories, env = process.env, list = readdir, read = readFile } = {},
) {
  directories ??= [
    ...new Set(
      [
        tmpdir(),
        env.TEMP,
        env.TMP,
        env.TMPDIR,
        env.XDG_RUNTIME_DIR,
        env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Temp'),
      ]
        .filter(Boolean)
        .map((base) => join(base, 'avd', 'running')),
    ),
  ];
  const matches = [],
    seen = new Set();
  for (const directory of directories) {
    let names;
    try {
      names = await list(directory);
    } catch {
      continue;
    }
    if (names.length > 512) throw new ReplayError('grpc_discovery');
    for (const name of names.filter((item) => /^pid_\d+\.ini$/.test(item))) {
      const file = resolve(directory, name),
        identity = process.platform === 'win32' ? file.toLowerCase() : file;
      if (seen.has(identity)) continue;
      seen.add(identity);
      let text;
      try {
        text = await read(file, 'utf8');
      } catch {
        continue;
      }
      const entry = parseEmulatorDiscovery(text, serial);
      if (entry) matches.push(entry);
    }
  }
  if (matches.length !== 1) throw new ReplayError('grpc_discovery');
  return matches[0];
}
export function createGpsClient({ port, token }, { open = connectHttp2, timeoutMs = 4000 } = {}) {
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    typeof token !== 'string' ||
    token.length > 8192 ||
    !/^[\x21-\x7E]+$/.test(token)
  )
    throw new ReplayError('grpc_discovery');
  let session;
  try {
    session = open(`http://127.0.0.1:${port}`);
  } catch {
    throw new ReplayError('grpc_unavailable');
  }
  session.on('error', () => {});
  let busy = false;
  const invoke = (method, payload = Buffer.alloc(0)) =>
    new Promise((resolve, reject) => {
      if (busy || session.destroyed || session.closed) {
        reject(new ReplayError('grpc_unavailable'));
        return;
      }
      busy = true;
      let request,
        timer,
        settled = false,
        httpStatus,
        grpcStatus,
        size = 0;
      const chunks = [];
      const finish = (code, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        busy = false;
        if (code) {
          request?.close();
          reject(new ReplayError(code));
        } else resolve(result);
      };
      timer = setTimeout(() => finish('grpc_timeout'), timeoutMs);
      try {
        request = session.request({
          ':method': 'POST',
          ':path': `/android.emulation.control.EmulatorController/${method}`,
          'content-type': 'application/grpc',
          te: 'trailers',
          authorization: `Bearer ${token}`,
        });
        request.on('response', (headers) => {
          httpStatus = headers[':status'];
          grpcStatus = headers['grpc-status'];
          if (
            httpStatus === 200 &&
            !/^application\/grpc(?:$|[;+])/.test(String(headers['content-type'] ?? ''))
          )
            finish('grpc_protocol');
        });
        request.on('trailers', (headers) => {
          grpcStatus = headers['grpc-status'];
        });
        request.on('error', () => finish('grpc_unavailable'));
        request.on('aborted', () => finish('grpc_unavailable'));
        request.on('data', (chunk) => {
          size += chunk.length;
          if (size > 1029) finish('grpc_protocol');
          else chunks.push(chunk);
        });
        request.on('end', () => {
          if (httpStatus === 401 || httpStatus === 403 || grpcStatus === '7' || grpcStatus === '16')
            return finish('grpc_auth');
          if (httpStatus !== 200) return finish('grpc_unavailable');
          if (grpcStatus !== '0') return finish('grpc_protocol');
          const bytes = Buffer.concat(chunks);
          if (bytes.length < 5 || bytes[0] !== 0 || bytes.readUInt32BE(1) !== bytes.length - 5)
            return finish('grpc_protocol');
          finish(undefined, bytes.subarray(5));
        });
        const frame = Buffer.alloc(5 + payload.length);
        frame.writeUInt32BE(payload.length, 1);
        payload.copy(frame, 5);
        request.end(frame);
      } catch {
        finish('grpc_unavailable');
      }
    });
  return {
    async get() {
      return decodeGpsState(await invoke('getGps'));
    },
    async write(sentence) {
      const response = await invoke('setGps', encodeGpsState(sentence));
      if (response.length) throw new ReplayError('grpc_protocol');
    },
    close() {
      session.destroy();
    },
  };
}
export async function connectGps(
  serial,
  { discover = discoverEmulator, create = createGpsClient } = {},
) {
  const client = create(await discover(serial));
  try {
    if (!(await client.get()).passiveUpdate) throw new ReplayError('grpc_passive');
    return client;
  } catch (error) {
    client.close();
    throw error instanceof ReplayError ? error : new ReplayError('grpc_unavailable');
  }
}
