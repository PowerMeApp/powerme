import type { Db } from '../db/db.module.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import { stationCommand } from './station-command.js';

it('scopes reset to the operator/site and uses the OCPP call timeout option', async () => {
  const query = jest
    .fn()
    .mockResolvedValueOnce({ rows: [{ serial_number: 'CP1' }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [], rowCount: 0 })
    .mockResolvedValueOnce({ rows: [{ id: 1 }] })
    .mockResolvedValueOnce({ rows: [] });
  const call = jest.fn().mockResolvedValue({ status: 'Accepted' });
  const result = await stationCommand(
    { $client: { query } } as unknown as Db,
    { get: () => ({ client: { call } }) } as unknown as ConnectionRegistry,
    { userId: '1', role: 'operator_staff', operatorId: '2', siteId: '3' },
    '4',
    'reset',
    { request_id: 'be4de186-adb1-4a57-9ca2-cd43074579a3' },
  );
  expect(query.mock.calls[0][1]).toEqual(['4', ['3'], '2']);
  expect(call).toHaveBeenCalledWith('Reset', { type: 'Soft' }, { callTimeoutMs: 15000 });
  expect(result).toEqual({ command_id: '1', status: 'accepted' });
});
