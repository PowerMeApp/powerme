// fake-csms.mjs — CSMS giả cho cây kịch bản T251 (chạy offline, không DB).
//
// LÀM GÌ: RPCServer OCPP 1.6 strictMode, trả lời như station-power.test.mjs (Boot, Status, Heartbeat,
//   MeterValues, Start/Stop, DataTransfer) và thêm Authorize (thẻ demo Accepted). Ghi mọi bản tin nhận
//   được kèm số thứ tự kết nối (`conn`): bản tin phát bù sau rớt mạng nằm ở kết nối thứ 2 trở đi.
//   Gửi xuống trụ: RemoteStopTransaction, SetChargingProfile (TxProfile, đơn vị W).
// VÌ SAO TÁCH: run.mjs và test dùng chung; không sửa các test cũ của simulator.

import ocpp from 'ocpp-rpc';

const { RPCServer } = ocpp;

export async function startFakeCsms() {
  const rx = [];
  const server = new RPCServer({ protocols: ['ocpp1.6'], strictMode: true });
  let client = null;
  let conn = 0;
  let txSeq = 100;
  server.on('client', (c) => {
    client = c;
    const n = ++conn;
    const now = () => new Date().toISOString();
    const on = (action, reply) =>
      c.handle(action, ({ params }) => {
        rx.push({ action, params, conn: n, at: Date.now() });
        return reply(params);
      });
    on('BootNotification', () => ({ status: 'Accepted', currentTime: now(), interval: 60 }));
    on('StatusNotification', () => ({}));
    on('Heartbeat', () => ({ currentTime: now() }));
    on('MeterValues', () => ({}));
    on('Authorize', () => ({ idTagInfo: { status: 'Accepted' } }));
    on('StartTransaction', () => ({ transactionId: ++txSeq, idTagInfo: { status: 'Accepted' } }));
    on('StopTransaction', () => ({}));
    on('DataTransfer', () => ({ status: 'Accepted' }));
  });
  const http = await server.listen(0, '127.0.0.1');
  return {
    rx,
    url: `ws://127.0.0.1:${http.address().port}`,
    get connections() {
      return conn;
    },
    async remoteStop(transactionId) {
      if (!client) throw new Error('trụ chưa nối');
      return client.call('RemoteStopTransaction', { transactionId });
    },
    async txProfile({ connectorId, transactionId, limitW }) {
      if (!client) throw new Error('trụ chưa nối');
      return client.call('SetChargingProfile', {
        connectorId,
        csChargingProfiles: {
          chargingProfileId: 25104,
          transactionId,
          stackLevel: 0,
          chargingProfilePurpose: 'TxProfile',
          chargingProfileKind: 'Relative',
          chargingSchedule: {
            chargingRateUnit: 'W',
            chargingSchedulePeriod: [{ startPeriod: 0, limit: limitW }],
          },
        },
      });
    },
    close: () => server.close({ force: true }),
  };
}
