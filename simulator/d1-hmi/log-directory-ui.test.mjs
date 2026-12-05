import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

async function page(t, name) {
  const html = await readFile(new URL('./public/' + name + '.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost/sim/tru/TEST', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const events = {};
  dom.window.EventSource = class {
    addEventListener(name, fn) {
      events[name] = fn;
    }
  };
  for (const script of dom.window.document.querySelectorAll('script:not([src])'))
    if (script.type !== 'importmap') dom.window.eval(script.textContent);
  return {
    window: dom.window,
    document: dom.window.document,
    send: (name, data) => events[name]({ data: JSON.stringify(data) }),
  };
}
const entry = (overrides) => ({
  t: Date.now(),
  dir: 'in',
  kind: 'CALL',
  action: 'MeterValues',
  text: 'short preview',
  frame: [
    2,
    'message-123',
    'MeterValues',
    { payload: 'x'.repeat(400) + '<img src=x onerror=alert(1)>' },
  ],
  ...overrides,
});

test('log rows expand full JSON safely, retain error details and support older entries', async (t) => {
  const ui = await page(t, 'tru');
  ui.send('log', entry());
  const row = ui.document.querySelector('#log details');
  assert.ok(row.querySelector('summary'));
  assert.equal(row.open, false);
  row.querySelector('summary').click();
  assert.equal(row.open, true);
  assert.match(row.querySelector('pre').textContent, /message-123/);
  assert.ok(row.querySelector('pre').textContent.includes('x'.repeat(400)));
  assert.equal(row.querySelector('img'), null);
  ui.send(
    'log',
    entry({
      kind: 'ERROR',
      frame: [4, 'message-123', 'InternalError', 'Full error', { reason: 'details' }],
    }),
  );
  assert.match(ui.document.querySelector('#log details:last-child pre').textContent, /Full error/);
  ui.send('log', entry({ frame: undefined, text: 'older log entry' }));
  assert.match(
    ui.document.querySelector('#log details:last-child pre').textContent,
    /older log entry/,
  );
});

test('Heartbeat filter updates existing rows, keeps details and bounds log history to 300', async (t) => {
  const ui = await page(t, 'tru');
  ui.send('log', entry({ action: 'Heartbeat' }));
  const heartbeat = ui.document.querySelector('#log details');
  const filter = ui.document.getElementById('hideNoise');
  filter.click();
  assert.equal(heartbeat.hidden, true);
  ui.send('log', entry({ action: 'Heartbeat' }));
  assert.equal(ui.document.querySelector('#log details:last-child').hidden, true);
  filter.click();
  assert.equal(heartbeat.hidden, false);
  for (let i = 0; i < 301; i++) ui.send('log', entry({ text: 'row-' + i }));
  assert.equal(ui.document.querySelector('#log').childElementCount, 300);
  assert.match(ui.document.querySelector('#log details:first-child summary').textContent, /row-1/);
});

const station = (cpId, name, pending = false) => ({
  cpId,
  name,
  address: 'Site address',
  pending,
  displayCode: cpId,
  net: { state: pending ? 'offline' : 'online' },
  connectors: [],
  speed: 1,
  queue: 0,
  clockAheadSec: 0,
});
test('each site is its own collapsible box, retains collapse and password input through SSE', async (t) => {
  const ui = await page(t, 'tong');
  const data = {
    csmsUrl: 'ws://localhost/ocpp',
    stations: [
      station('A1', 'Site Alpha · DC 120 kW', true),
      station('A2', 'Site Alpha · AC 22 kW'),
      station('B1', 'Site Beta · DC 60 kW'),
    ],
  };
  ui.send('tong', data);
  const boxes = ui.document.querySelectorAll('#list > details.site');
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].querySelectorAll('[data-cp]').length, 2);
  assert.match(boxes[0].querySelector('summary').textContent, /2 trụ · 1 online/);
  boxes[1].open = false;
  const input = boxes[0].querySelector('input[type=password]');
  input.value = 'still typing';
  input.focus();
  ui.send('tong', data);
  assert.equal(boxes[1].open, false);
  assert.equal(input.value, 'still typing');
  assert.equal(ui.document.activeElement, input);
  const search = ui.document.getElementById('stationSearch');
  search.value = 'Beta';
  search.dispatchEvent(new ui.window.Event('input'));
  assert.equal(boxes[0].hidden, true);
  assert.equal(boxes[1].hidden, false);
});
