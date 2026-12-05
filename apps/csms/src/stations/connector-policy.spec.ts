import { MAX_CONNECTORS_PER_CP, isConnectorNo } from './connector-policy.js';
import { checkModel } from '../operator-api/admin-charge-point-models.js';
import { parseSpecsBody } from '../operator-api/charge-point-specs.js';
import { simulatorSpec } from '../operator-api/charge-point-simulator.js';
import { OcppServer } from '../ocpp-gateway/ocpp-server.js';
import type { Connection } from '../ocpp-gateway/connection-registry.js';
const model = (n: number) => ({
  code: 'DEMO-T235',
  vendor: 'PowerMe demo',
  series: 'D1',
  display_prefix: 'DEMO',
  rated_power_kw: 120,
  min_voltage_v: 150,
  max_voltage_v: 1000,
  connectors: Array.from({ length: n }, (_, i) => ({
    type: i === 3 ? 'type2' : 'ccs2',
    max_current_a: 200,
  })),
});
describe('T235 connector policy', () => {
  it.each([1, 4, 8])('accepts %i guns and model/spec input', (n) => {
    expect(isConnectorNo(n)).toBe(true);
    expect(checkModel(model(n)).errors).toEqual([]);
    expect(
      parseSpecsBody({
        reason: 'T235 test',
        connectors: Array.from({ length: n }, (_, i) => ({
          connector_no: i + 1,
          connector_type: 'ccs2',
          max_power_kw: 60,
        })),
      }).connectors,
    ).toHaveLength(n);
  });
  it.each([0, 9, -1, 1.5, NaN, '4'])('rejects invalid gun %s', (n) => {
    expect(isConnectorNo(n)).toBe(false);
    expect(() =>
      parseSpecsBody({
        reason: 'T235 test',
        connectors: [{ connector_no: n, connector_type: 'ccs2', max_power_kw: 60 }],
      }),
    ).toThrow();
  });
  it.each([0, 9])('rejects %i guns at model input', (n) =>
    expect(checkModel(model(n)).errors.length).toBeGreaterThan(0),
  );
  it('keeps zero specific to station operations', () => {
    expect(MAX_CONNECTORS_PER_CP).toBe(8);
    expect(isConnectorNo(0, true)).toBe(true);
    expect(isConnectorNo(9, true)).toBe(false);
  });
  it('preserves mixed capabilities and actual gun numbers in simulator configuration', () => {
    const result = JSON.parse(
      simulatorSpec(120, [
        { connector_no: 1, connector_type: 'ccs2', max_power_kw: '60' },
        { connector_no: 3, connector_type: 'gbt', max_power_kw: '60' },
        { connector_no: 4, connector_type: 'type2', max_power_kw: '22' },
      ]),
    );
    expect(result.guns.map((g: { id: number }) => g.id)).toEqual([1, 3, 4]);
    expect(result.guns[2]).toMatchObject({ type: 'type2', kind: 'ac', reportsSoc: false });
  });
  it('requests zero and database gun numbers including gaps', async () => {
    const call = jest.fn().mockResolvedValue({ status: 'Accepted' });
    const connectorNumbers = jest.fn().mockResolvedValue([1, 3]);
    const syncAvailability = jest.fn().mockResolvedValue([]);
    await OcppServer.prototype.syncConnectorStatus.call(
      {
        registry: { connectorNumbers, syncAvailability },
        logger: { log: jest.fn(), warn: jest.fn() },
      } as unknown as OcppServer,
      {
        chargePointId: 235,
        identity: 'CP235',
        epoch: 2,
        client: { call },
      } as unknown as Connection,
    );
    expect(syncAvailability).toHaveBeenCalledWith(235, 'CP235', 'boot', null, 2);
    expect(connectorNumbers).toHaveBeenCalledWith(235);
    expect(call.mock.calls.map((c) => c[1].connectorId)).toEqual([0, 1, 3]);
  });
  it('refreshes status even when reconnect availability sync fails', async () => {
    const call = jest.fn().mockResolvedValue({ status: 'Accepted' });
    const warn = jest.fn();
    await OcppServer.prototype.syncConnectorStatus.call(
      {
        registry: {
          connectorNumbers: jest.fn().mockResolvedValue([1]),
          syncAvailability: jest.fn().mockRejectedValue(new Error('database unavailable')),
        },
        logger: { log: jest.fn(), warn },
      } as unknown as OcppServer,
      {
        chargePointId: 235,
        identity: 'CP235',
        epoch: 2,
        client: { call },
      } as unknown as Connection,
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('database unavailable'));
    expect(call.mock.calls.map((c) => c[1].connectorId)).toEqual([0, 1]);
  });
});
