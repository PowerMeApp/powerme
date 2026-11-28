import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  ReplayError,
  safeMessage,
  encodeGpsState,
  decodeGpsState,
  parseEmulatorDiscovery,
  parseOptions,
  selectDevice,
  decodePolyline6,
  prepareRoute,
  speedAt,
  advance,
  sampleAt,
  distance,
  bearing,
  estimateSeconds,
  rmc,
  ReplayControls,
  runReplay,
  TOOL_FIXTURE,
} from './gps-replay-core.mjs';
import {
  main,
  connectAdb,
  discoverEmulator,
  createGpsClient,
  connectGps,
  loadAdapter,
  fetchSeedRoute,
  FROM,
  TO,
} from './replay-nvhsv-metro.mjs';

const fixture = () => structuredClone(TOOL_FIXTURE);
const route = () => prepareRoute(fixture());
function encode(points) {
  let lat = 0,
    lon = 0,
    encoded = '';
  for (const [x, y] of points) {
    const nextLat = Math.round(y * 1e6),
      nextLon = Math.round(x * 1e6);
    for (let delta of [nextLat - lat, nextLon - lon]) {
      let value = delta < 0 ? -delta * 2 - 1 : delta * 2;
      while (value >= 32) {
        encoded += String.fromCharCode((value % 32) + 95);
        value = Math.floor(value / 32);
      }
      encoded += String.fromCharCode(value + 63);
    }
    lat = nextLat;
    lon = nextLon;
  }
  return encoded;
}
function fields(sentence) {
  return sentence.slice(1).split('*')[0].split(',');
}
function pointOf(sentence) {
  const f = fields(sentence),
    coordinate = (s, sign) =>
      (Math.floor(Number(s) / 100) + Number(s.slice(-8)) / 60) *
      (['S', 'W'].includes(sign) ? -1 : 1);
  return [coordinate(f[5], f[6]), coordinate(f[3], f[4])];
}
function seedPayload() {
  const payload = fixture(),
    r = payload.routes[0];
  r.geometry = encode([FROM, [106.8009, 10.87], TO]);
  r.legs[0].steps[0].maneuver.location = [...FROM];
  r.legs[0].steps[1].maneuver.location = [106.8009, 10.87];
  r.legs[0].steps[2].maneuver.location = [...TO];
  return payload;
}
function adapterFor(operation) {
  return {
    navigationRequest(coordinates, query, destination) {
      assert.equal(coordinates, '106.8009,10.8752;106.801,10.866.json');
      assert.equal(query.get('alternatives'), 'false');
      assert.deepEqual(destination, { latitude: 10.866, longitude: 106.801 });
      return { coordinates, query };
    },
    VietmapNavigation: class {
      constructor(key) {
        assert.equal(key, 'test-key');
      }
      route(input, signal) {
        return operation(input, signal);
      }
    },
  };
}

test('few CLI controls validate ranges, duplicates and emulator serials', () => {
  assert.deepEqual(parseOptions([]), { speed: 2, dryRun: false, help: false });
  assert.equal(parseOptions(['--speed', '5', '--device', 'emulator-5554']).speed, 5);
  for (const args of [
    ['--speed'],
    ['--speed', 'NaN'],
    ['--speed', '0'],
    ['--speed', '5.1'],
    ['--speed', '2', '--speed', '3'],
    ['--device'],
    ['--device', 'USB123'],
    ['--device', 'emulator-5555'],
    ['--device', 'emulator-99998'],
    ['--oops'],
  ])
    assert.throws(() => parseOptions(args), /Use --speed/);
});
test('device guards reject physical, offline, missing and ambiguous devices before fetching', () => {
  const header = 'List of devices attached\n';
  assert.equal(selectDevice(header + 'emulator-5554 device product:test\n'), 'emulator-5554');
  assert.equal(
    selectDevice(header + 'USB123 device\nemulator-5554 device\n', 'emulator-5554'),
    'emulator-5554',
  );
  for (const output of [
    '',
    'emulator-5554 offline',
    'USB123 device',
    'emulator-5554 device\nemulator-5556 device',
    'USB123 device\nemulator-5554 device',
  ])
    assert.throws(() => selectDevice(header + output), /online Android emulator/);
  for (const serial of ['USB123', 'emulator-5556', 'emulator-5555'])
    assert.throws(
      () => selectDevice(header + 'emulator-5554 device', serial),
      /online Android emulator/,
    );
  assert.throws(
    () => selectDevice(header + 'emulator-5554 offline', 'emulator-5554'),
    /online Android emulator/,
  );
});
test('polyline6 uses lon/lat in degrees and rejects truncated, invalid and out-of-range components', () => {
  assert.deepEqual(decodePolyline6('???o}@o}@?'), [
    [0, 0],
    [0.001, 0],
    [0.001, 0.001],
  ]);
  assert.deepEqual(
    decodePolyline6(
      encode([
        [-180, -90],
        [180, 90],
      ]),
    ),
    [
      [-180, -90],
      [180, 90],
    ],
  );
  for (const invalid of [
    '',
    '?',
    '??',
    '???_',
    '???\n',
    '~~~~~~~?',
    encode([
      [0, 91],
      [0, 0],
    ]),
    encode([
      [181, 0],
      [0, 0],
    ]),
  ])
    assert.throws(() => decodePolyline6(invalid), /Route geometry/);
});
test('geographic units, cardinal headings and interpolation stay on the polyline', () => {
  assert.ok(Math.abs(distance([0, 0], [0.001, 0]) - 111.195) < 0.01);
  for (const [p, expected] of [
    [[0.001, 0], 90],
    [[0, -0.001], 180],
    [[-0.001, 0], 270],
    [[0, 0.001], 0],
  ])
    assert.ok(Math.abs(bearing([0, 0], p) - expected) < 0.001);
  const r = route(),
    halfway = sampleAt(r, r.total / 4);
  assert.ok(Math.abs(halfway.point[0] - 0.0005) < 1e-8);
  assert.equal(halfway.point[1], 0);
  assert.equal(halfway.heading, 90);
  assert.deepEqual(sampleAt(r, r.total).point, [0.001, 0.001]);
});
test('maneuvers project in travel order even when a later road repeats an earlier segment', () => {
  const payload = fixture(),
    r = payload.routes[0];
  r.geometry = encode([
    [0, 0],
    [0.002, 0],
    [0.002, 0.002],
    [0, 0.002],
    [0, 0],
    [0.002, 0],
  ]);
  r.legs[0].steps[1].maneuver.location = [0, 0.002];
  r.legs[0].steps[2].maneuver.location = [0.001, 0];
  const prepared = prepareRoute(payload);
  assert.ok(prepared.sections[1].start > 600);
  assert.ok(prepared.sections[2].start > 900);
  r.legs[0].steps[1].maneuver.location = [1, 1];
  assert.throws(() => prepareRoute(payload), /Route geometry/);
});
test('bad step units, reversed maneuvers and zero geometry cannot silently fall back to a straight route', () => {
  for (const mutate of [
    (p) => (p.routes[0].duration = -1),
    (p) => (p.routes[0].legs[0].steps[0].duration = NaN),
    (p) => (p.routes[0].geometry = '????'),
    (p) => p.routes[0].legs[0].steps.reverse(),
    (p) => (p.routes[0].legs = []),
  ]) {
    const p = fixture();
    mutate(p);
    assert.throws(() => prepareRoute(p), /Route geometry/);
  }
});
test('1x begins 80 m BEFORE the turn; boundary integration cannot leap through it at 5x', () => {
  const r = route(),
    turn = r.turns[0],
    base = 111.195 / 14;
  assert.equal(speedAt(r, turn - 81, 2), base * 2);
  assert.equal(speedAt(r, turn - 80, 5), base);
  assert.equal(speedAt(r, turn - 10, 5), base);
  const start = turn - 81,
    result = advance(r, start, 2, 5);
  assert.ok(result <= turn - 80 + 2 * base);
  assert.ok(estimateSeconds(r, 5) < estimateSeconds(r, 2));
  assert.ok(estimateSeconds(r, 5) > estimateSeconds(r, 1) * 0.6);
  assert.ok(speedAt(r, 0, 5) <= 22.22);
});
test('zero-duration steps use a bounded route baseline; zero route timing uses a sensible fallback', () => {
  const p = fixture();
  p.routes[0].legs[0].steps[0].duration = 0;
  assert.ok(speedAt(prepareRoute(p), 0, 1) > 7);
  p.routes[0].duration = 0;
  assert.equal(speedAt(prepareRoute(p), 0, 1), 8.333);
});
test('RMC carries real UTC, knots, bearing, hemisphere, coordinate carry and a valid checksum', () => {
  const sentence = rmc(
    [106.8009, 10.8752],
    (1852 / 3600) * 12,
    270,
    new Date('2026-11-28T23:59:58.125Z'),
  );
  const f = fields(sentence);
  assert.deepEqual(f.slice(0, 10), [
    'GPRMC',
    '235958',
    'A',
    '1052.51200',
    'N',
    '10648.05400',
    'E',
    '12.000',
    '270',
    '281126',
  ]);
  assert.deepEqual(f.slice(10), ['0.0', 'E']);
  let checksum = 0;
  for (const c of sentence.slice(1, sentence.indexOf('*'))) checksum ^= c.charCodeAt(0);
  assert.equal(parseInt(sentence.split('*')[1], 16), checksum);
  assert.deepEqual(pointOf(sentence), [106.8009, 10.8752]);
  const south = fields(rmc([-179.9999999999, -89.9999999999], 0, 359.9999));
  assert.deepEqual(south.slice(3, 9), ['9000.00000', 'S', '18000.00000', 'W', '0.000', '0']);
  for (const call of [
    () => rmc([0, 91], 0, 0),
    () => rmc([0, 0], -1, 0),
    () => rmc([0, 0], 0, NaN),
    () => rmc([0, 0], 0, 0, new Date(NaN)),
  ])
    assert.throws(call, /Route geometry/);
});
async function simulate({
  start = true,
  latency = 0,
  onSleep = () => {},
  onWrite = () => {},
} = {}) {
  const controls = new ReplayControls();
  if (start) controls.toggle();
  let clock = 0,
    ticks = 0,
    active = 0,
    maxActive = 0;
  const samples = [];
  const result = await runReplay(route(), {
    controls,
    speed: 2,
    now: () => clock,
    wallNow: () => new Date(Date.UTC(2026, 10, 28) + clock),
    async write(sentence) {
      active++;
      maxActive = Math.max(active, maxActive);
      await Promise.resolve();
      samples.push({ sentence, clock });
      clock += latency;
      onWrite(controls, samples);
      active--;
    },
    async sleep(ms) {
      clock += ms;
      ticks++;
      assert.ok(ticks < 250);
      onSleep(controls, ticks, (ms) => {
        clock += ms;
      });
    },
  });
  return { samples, result, maxActive };
}
test('origin hold refreshes UTC at zero speed until Enter; cancellation sends final stop', async () => {
  const { samples, result } = await simulate({
    start: false,
    onSleep(c, ticks) {
      if (ticks === 3) c.cancel();
    },
  });
  assert.equal(result.arrived, false);
  assert.ok(samples.every(({ sentence }) => fields(sentence)[7] === '0.000'));
  assert.ok(samples.every(({ sentence }) => distance(pointOf(sentence), [0, 0]) < 0.001));
  assert.notEqual(fields(samples[0].sentence)[1], fields(samples.at(-1).sentence)[1]);
});
test('arrival holds endpoint zero speed for at least 3 s, writes never overlap, final speed is zero', async () => {
  const { samples, result, maxActive } = await simulate();
  assert.equal(result.arrived, true);
  assert.equal(maxActive, 1);
  const endpoint = samples.filter(
    ({ sentence }) => distance(pointOf(sentence), [0.001, 0.001]) < 0.01,
  );
  assert.ok(endpoint.length >= 7);
  assert.ok(endpoint.at(-1).clock - endpoint[0].clock >= 3000);
  assert.ok(endpoint.every(({ sentence }) => fields(sentence)[7] === '0.000'));
});
test('slow ADB and long pause/resume never cause catch-up jumps', async () => {
  const { samples, maxActive } = await simulate({
    latency: 4000,
    onSleep(c, ticks, jump) {
      if (ticks === 4 || ticks === 8) {
        c.toggle();
        jump(600000);
      }
    },
  });
  assert.equal(maxActive, 1);
  for (let i = 1; i < samples.length; i++)
    assert.ok(
      distance(pointOf(samples[i - 1].sentence), pointOf(samples[i].sentence)) <=
        22.22 * 0.5 + 0.01,
    );
  const paused = samples.slice(4, 8);
  assert.ok(paused.every(({ sentence }) => fields(sentence)[7] === '0.000'));
});
test('writer failure attempts one serialized last zero-speed fix, then fails safely', async () => {
  const controls = new ReplayControls();
  controls.toggle();
  const sentences = [];
  await assert.rejects(
    runReplay(route(), {
      controls,
      async write(s) {
        sentences.push(s);
        if (sentences.length === 1) throw new Error('private-url');
      },
    }),
    /private-url/,
  );
  assert.equal(sentences.length, 2);
  assert.equal(fields(sentences.at(-1))[7], '0.000');
});
test('dry-run and help never access env, compiled adapter, credentials or ADB', async () => {
  const logs = [],
    forbidden = () => {
      throw new Error('must not run');
    };
  const deps = {
    env: new Proxy({}, { get: forbidden }),
    connectGps: forbidden,
    connectAdb: forbidden,
    loadAdapter: forbidden,
    listen: forbidden,
    log: (s) => logs.push(s),
  };
  await main(['--dry-run'], deps);
  await main(['--help'], deps);
  assert.match(logs[0], /TOOL TEST ONLY/);
  assert.match(logs[0], /No API, credentials, adapter or ADB/);
  assert.match(logs[1], /--env-file=infra\/.env/);
});
test('failed device preflight prevents provider loading and fetching', async () => {
  let loaded = false;
  await assert.rejects(
    main([], {
      listen: () => () => {},
      connectAdb: async () => {
        throw new ReplayError('device');
      },
      loadAdapter: () => {
        loaded = true;
      },
      log() {},
    }),
    /online Android emulator/,
  );
  assert.equal(loaded, false);
});
test('fixed provider request is once only, including failure; raw errors never enter the safe message', async () => {
  let calls = 0;
  const r = await fetchSeedRoute(
    adapterFor(async () => {
      calls++;
      return seedPayload();
    }),
    'test-key',
  );
  assert.equal(calls, 1);
  assert.ok(r.total > 1000);
  const secret = 'https://maps.vietmap.vn/private?apikey=test-key';
  await assert.rejects(
    fetchSeedRoute(
      adapterFor(async () => {
        calls++;
        throw new Error(secret);
      }),
      'test-key',
    ),
    (error) => {
      assert.equal(safeMessage(error).includes(secret), false);
      assert.equal(error.cause, undefined);
      return error.code === 'provider';
    },
  );
  assert.equal(calls, 2);
  assert.equal(safeMessage(new Error(secret)).includes('test-key'), false);
});
test('missing key and pre-cancel consume zero requests; wrong live endpoint is rejected', async () => {
  let calls = 0;
  const adapter = adapterFor(async () => {
    calls++;
    return fixture();
  });
  await assert.rejects(fetchSeedRoute(adapter, ''), /VIETMAP_SEARCH_API_KEY/);
  await assert.rejects(fetchSeedRoute(adapter, 'test-key', AbortSignal.abort()), /cancelled/);
  assert.equal(calls, 0);
  await assert.rejects(fetchSeedRoute(adapter, 'test-key'), /Route geometry/);
  assert.equal(calls, 1);
});
test('live CLI orchestration holds origin, fetches once, uses fixed key only in RAM and cleans up', async () => {
  let calls = 0,
    cleanup = false,
    gpsClosed = false;
  const logs = [];
  const result = await main(['--device', 'emulator-5554', '--speed', '3'], {
    env: { VIETMAP_SEARCH_API_KEY: 'test-key' },
    log: (s) => logs.push(s),
    listen(c) {
      c.toggle();
      return () => {
        cleanup = true;
      };
    },
    async connectAdb(serial) {
      assert.equal(serial, 'emulator-5554');
      return { serial, write() {} };
    },
    async connectGps() {
      return {
        write() {},
        close() {
          gpsClosed = true;
        },
      };
    },
    async loadAdapter() {
      return adapterFor(async () => {
        calls++;
        return seedPayload();
      });
    },
    async runReplay(r, options) {
      assert.equal(options.controls.paused, true);
      assert.equal(options.speed, 3);
      assert.ok(r.total > 1000);
      return { arrived: false };
    },
  });
  assert.equal(calls, 1);
  assert.equal(cleanup, true);
  assert.equal(gpsClosed, true);
  assert.equal(result.arrived, false);
  assert.ok(logs.every((s) => !s.includes('test-key')));
});
test('ADB validates one selected emulator without sending GPS or opening an alternate console transport', async () => {
  const calls = [],
    command = async (_adb, args) => {
      calls.push(args);
      return args[0] === 'devices' ? 'emulator-5554 device' : 'Android Debug Bridge';
    };
  const adb = await connectAdb('emulator-5554', { root: '/missing', env: {}, command });
  assert.equal(adb.serial, 'emulator-5554');
  assert.ok(calls.every((args) => ['version', 'devices'].includes(args[0])));
});
test('missing compiled adapter is a clear, secret-safe prerequisite failure without rebuilding', async () => {
  await assert.rejects(
    loadAdapter('/missing'),
    (error) => error.code === 'artifact' && /missing\/stale/.test(safeMessage(error)),
  );
});

test('cancelling before the first GPS attempt performs no origin or cleanup write', async () => {
  const controls = new ReplayControls();
  controls.cancel();
  let writes = 0;
  const result = await runReplay(route(), {
    controls,
    async write() {
      writes++;
    },
  });
  assert.equal(writes, 0);
  assert.equal(result.arrived, false);
});
test('cancel during provider completion cannot move the emulator to the route origin', async () => {
  let controls,
    played = false,
    cleanup = false,
    calls = 0;
  await assert.rejects(
    main([], {
      env: { VIETMAP_SEARCH_API_KEY: 'test-key' },
      log() {},
      listen(c) {
        controls = c;
        return () => {
          cleanup = true;
        };
      },
      async connectAdb() {
        return {
          serial: 'emulator-5554',
          write() {
            assert.fail('no GPS write');
          },
        };
      },
      async connectGps() {
        return { write() {}, close() {} };
      },
      async loadAdapter() {
        return adapterFor(async () => {
          calls++;
          controls.cancel();
          return seedPayload();
        });
      },
      async runReplay() {
        played = true;
      },
    }),
    /cancelled/,
  );
  assert.equal(calls, 1);
  assert.equal(played, false);
  assert.equal(cleanup, true);
});

test('fixed GpsState wire contract preserves checked RMC position, speed in knots and bearing', () => {
  const sentence = rmc([106.801, 10.8753], 7, 123);
  const bytes = encodeGpsState(sentence);
  assert.deepEqual([...bytes.subarray(0, 3)], [8, 1, 17]);
  assert.equal(bytes[11], 25);
  assert.equal(bytes[20], 33);
  assert.equal(bytes[29], 41);
  assert.equal(bytes[38], 49);
  assert.ok(Math.abs(bytes.readDoubleLE(3) - 10.8753) < 1e-10);
  assert.ok(Math.abs(bytes.readDoubleLE(12) - 106.801) < 1e-10);
  assert.equal(bytes.readDoubleLE(21), 13.607);
  assert.equal(bytes.readDoubleLE(30), 123);
  assert.deepEqual([...bytes.subarray(-2)], [56, 8]);
  const fix = decodeGpsState(bytes);
  assert.equal(fix.passiveUpdate, true);
  assert.equal(fix.speedKnots, 13.607);
  assert.equal(fix.bearing, 123);
  const south = decodeGpsState(encodeGpsState(rmc([-106.801, -10.8753], 0, 270)));
  assert.ok(Math.abs(south.latitude + 10.8753) < 1e-10);
  assert.ok(Math.abs(south.longitude + 106.801) < 1e-10);
  for (const value of [
    undefined,
    '',
    sentence.replace('13.607', '18.000'),
    sentence + '\ngeo fix 0 0',
    '$GPRMC,garbage*00',
  ])
    assert.throws(() => encodeGpsState(value), /Route geometry/);
});
test('GPS protobuf decoder rejects truncated, duplicate, wrong-wire and out-of-range responses', () => {
  const good = encodeGpsState(rmc(FROM, 7, 123));
  const nan = Buffer.from(good);
  nan.writeDoubleLE(NaN, 3);
  const range = Buffer.from(good);
  range.writeDoubleLE(91, 3);
  for (const bytes of [
    good.subarray(0, 5),
    Buffer.concat([good, Buffer.from([8, 1])]),
    Buffer.from([18, 1, 0]),
    Buffer.alloc(1025),
    nan,
    range,
  ])
    assert.throws(() => decodeGpsState(bytes), /invalid response/);
});
const discovery = (extra = '') =>
  `port.serial=5554\nemulator.version=35.6.11.0\ngrpc.port=8554\ngrpc.token=synthetic-private-token\n${extra}`;
test('private discovery matches serial, bounded loopback port and version without exposing token', () => {
  assert.equal(parseEmulatorDiscovery(discovery(), 'emulator-5554').port, 8554);
  assert.equal(parseEmulatorDiscovery(discovery(), 'emulator-5556'), undefined);
  for (const text of [
    discovery('grpc.port=9999'),
    discovery().replace('8554', '65536'),
    discovery().replace('synthetic-private-token', 'bad\rtoken'),
    discovery().replace('synthetic-private-token', ''),
    'x'.repeat(65537),
  ])
    assert.throws(
      () => parseEmulatorDiscovery(text, 'emulator-5554'),
      /private gRPC runtime discovery/,
    );
  assert.throws(
    () => parseEmulatorDiscovery(discovery().replace('35.6.11.0', '36.0.0'), 'emulator-5554'),
    /unit check/,
  );
});
test('runtime search ignores unrelated serials and rejects ambiguous selected-emulator entries', async () => {
  const args = {
    directories: ['/runtime'],
    list: async () => ['pid_1.ini', 'pid_2.ini', '../outside.ini'],
    read: async (path) =>
      path.endsWith('pid_1.ini') ? discovery().replace('5554', '5556') : discovery(),
  };
  assert.equal((await discoverEmulator('emulator-5554', args)).port, 8554);
  await assert.rejects(
    discoverEmulator('emulator-5554', { ...args, read: async () => discovery() }),
    /unique private/,
  );
  await assert.rejects(
    discoverEmulator('emulator-5554', { ...args, list: async () => [] }),
    /unique private/,
  );
});
function grpcFixture(respond) {
  const session = new EventEmitter();
  session.destroyed = false;
  session.closed = false;
  session.requests = [];
  session.destroy = () => {
    session.destroyed = true;
  };
  session.request = (headers) => {
    const request = new EventEmitter();
    request.headers = headers;
    request.closed = false;
    request.close = () => {
      request.closed = true;
    };
    request.end = (bytes) => {
      request.bytes = bytes;
      queueMicrotask(() => respond(request));
    };
    session.requests.push(request);
    return request;
  };
  let url;
  const client = createGpsClient(
    { port: 8554, token: 'synthetic-private-token' },
    {
      open: (value) => {
        url = value;
        return session;
      },
      timeoutMs: 15,
    },
  );
  return { client, session, url };
}
function grpcReply(
  request,
  payload = Buffer.alloc(0),
  { status = '0', frame, contentType = 'application/grpc' } = {},
) {
  const bytes = frame ?? Buffer.concat([Buffer.from([0, 0, 0, 0, payload.length]), payload]);
  request.emit('response', { ':status': 200, 'content-type': contentType });
  request.emit('data', bytes.subarray(0, 3));
  request.emit('data', bytes.subarray(3));
  request.emit('trailers', {
    'grpc-status': status,
    'grpc-message': 'must-not-log-private-token-or-payload',
  });
  request.emit('end');
}
test('gRPC uses fixed loopback, fixed methods, private bearer and standard bounded frame; close destroys session', async () => {
  const fix = encodeGpsState(rmc(FROM, 7, 123));
  const { client, session, url } = grpcFixture((req) =>
    grpcReply(req, req.headers[':path'].endsWith('/getGps') ? fix : Buffer.alloc(0)),
  );
  assert.equal(url, 'http://127.0.0.1:8554');
  assert.equal((await client.get()).bearing, 123);
  await client.write(rmc(FROM, 7, 123));
  assert.deepEqual(
    session.requests.map((req) => req.headers[':path']),
    [
      '/android.emulation.control.EmulatorController/getGps',
      '/android.emulation.control.EmulatorController/setGps',
    ],
  );
  assert.equal(session.requests[0].headers.authorization, 'Bearer synthetic-private-token');
  assert.deepEqual([...session.requests[0].bytes], [0, 0, 0, 0, 0]);
  const sent = session.requests[1].bytes;
  assert.equal(sent[0], 0);
  assert.equal(sent.readUInt32BE(1), sent.length - 5);
  assert.equal(decodeGpsState(sent.subarray(5)).speedKnots, 13.607);
  client.close();
  assert.equal(session.destroyed, true);
});
test('gRPC rejects auth, malformed/compressed/oversized frames and wrong content type with sanitized errors', async () => {
  for (const options of [
    { status: '16' },
    { status: '7' },
    { frame: Buffer.from([1, 0, 0, 0, 0]) },
    { frame: Buffer.from([0, 0, 0, 0, 9]) },
    { frame: Buffer.alloc(1030) },
    { contentType: 'text/html' },
  ]) {
    const { client, session } = grpcFixture((req) => grpcReply(req, Buffer.alloc(0), options));
    await assert.rejects(
      client.get(),
      (error) =>
        ['grpc_auth', 'grpc_protocol'].includes(error.code) &&
        !safeMessage(error).includes('private-token'),
    );
    assert.equal(session.requests[0].closed, true);
    client.close();
    assert.equal(session.destroyed, true);
  }
});
test('gRPC timeout closes request, concurrent writes are rejected, and client cleanup is explicit', async () => {
  const { client, session } = grpcFixture(() => {});
  const pending = client.get();
  await assert.rejects(client.write(rmc(FROM, 0, 0)), (error) => error.code === 'grpc_unavailable');
  await assert.rejects(pending, (error) => error.code === 'grpc_timeout');
  assert.equal(session.requests[0].closed, true);
  client.close();
  assert.equal(session.destroyed, true);
});
test('required gRPC preflight closes rejected/inactive clients and prevents provider loading on failure', async () => {
  let closed = false,
    loaded = false;
  await assert.rejects(
    connectGps('emulator-5554', {
      discover: async () => ({ port: 8554, token: 'private' }),
      create: () => ({
        async get() {
          return { passiveUpdate: false };
        },
        close() {
          closed = true;
        },
      }),
    }),
    /passive GPS updates/,
  );
  assert.equal(closed, true);
  await assert.rejects(
    main([], {
      listen: () => () => {},
      connectAdb: async () => ({ serial: 'emulator-5554' }),
      connectGps: async () => {
        throw new ReplayError('grpc_auth');
      },
      loadAdapter: async () => {
        loaded = true;
      },
      log() {},
    }),
    /authentication was rejected/,
  );
  assert.equal(loaded, false);
});
