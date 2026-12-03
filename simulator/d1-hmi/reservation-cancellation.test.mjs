import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerHandlers } from './ocpp-commands.mjs';
import { ReservationBook, pinTag } from './reservation-book.mjs';

function fixture() {
  const file = join(mkdtempSync(join(tmpdir(), 'powerme-cancel-')), 'book');
  const book = new ReservationBook(file);
  const handlers = new Map();
  const conns = new Map([[1, { id: 1 }]]);
  registerHandlers(
    { handle: (name, fn) => handlers.set(name, fn) },
    { book, conns, idleStatus: () => 'Available', setStatus: async () => {} },
  );
  book.reserve(1, 12, pinTag(12, '123456'), Date.now() + 60000, Date.now());
  const data = { actionId: '12345678-1234-4234-9234-123456789abc', number: 12, gun: 1 };
  const command = {
    vendorId: 'vn.powerme.reservation',
    messageId: 'Cancel',
    data: JSON.stringify(data),
  };
  return { book, file, data, command, call: (p) => handlers.get('DataTransfer')({ params: p }) };
}
test('operator cancel validates vendor, message, payload, correlation, number and gun', async () => {
  const f = fixture();
  for (const [command, status] of [
    [{ ...f.command, vendorId: 'legacy' }, 'UnknownVendorId'],
    [{ ...f.command, messageId: 'legacy' }, 'UnknownMessageId'],
    [{ ...f.command, data: 'bad' }, 'Rejected'],
    ...[
      { ...f.data, actionId: 'wrong' },
      { ...f.data, gun: 2 },
      { ...f.data, number: 13 },
      { ...f.data, extra: true },
    ].map((data) => [{ ...f.command, data: JSON.stringify(data) }, 'Rejected']),
  ])
    assert.equal((await f.call(command)).status, status);
  assert.equal(f.book.rows[0].outcome, undefined);
});
test('correlated cancellation persists before reply, replays after restart, and cannot be replaced', async () => {
  const f = fixture();
  const reply = await f.call(f.command);
  assert.equal(reply.status, 'Accepted');
  assert.deepEqual(JSON.parse(reply.data), {
    ...f.data,
    outcome: 'cancelled',
    at: f.book.rows[0].at,
  });
  assert.deepEqual(await f.call(f.command), reply);
  const restarted = new ReservationBook(f.file);
  assert.equal(restarted.rows[0].cancelActionId, f.data.actionId);
  assert.equal(restarted.rows[0].outcome, 'cancelled');
  assert.equal(
    (
      await f.call({
        ...f.command,
        data: JSON.stringify({ ...f.data, actionId: '12345678-1234-4234-9234-123456789abd' }),
      })
    ).status,
    'Rejected',
  );
});
test('arrival and expiry take precedence over a later operator command', async () => {
  const f = fixture();
  f.book.checkIn(1, '123456', Date.now());
  assert.equal((await f.call(f.command)).status, 'Rejected');
  assert.equal(f.book.rows[0].outcome, 'arrived');
  const expired = fixture();
  expired.book.rows[0].expires = Date.now() - 1;
  assert.equal((await expired.call(expired.command)).status, 'Rejected');
});
