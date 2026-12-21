# Session telemetry (T249)

Connect with WebSocket to `/api/{driver|operator|admin}/v1/sessions/{id}/telemetry`.
Use WSS through the existing HTTPS proxy. Send `{"token":"<access JWT>","after":"0"}`
within five seconds of opening the socket. Tokens and cursors are strings.

- Driver sees their own session. Admin sees every session. Operator sees sessions at sites
  authorized by their current region assignments.
- The server sends `{"type":"telemetry","cursor":"123","samples":[...]}` in ascending sample ID order.
  Save the most recent processed cursor and send it as `after` when reconnecting. Reconnect with a
  fresh JWT after token expiry. Close code 1008 indicates access or subscription rejection.
- Samples carry the stored value and unit, CP and CSMS timestamps, the replay flag and
  `message_log_id` from the OCPP frame. Older samples can have a null frame ID.
- `power_limit_reason` is a stable code or `null`. Clients translate it for display.
- The simulator defaults to a 10-second sampling interval. Physical charger settings and supported
  measurands depend on the charger. CSMS tails committed samples every two seconds while subscribed.

The server evaluates live aggregate power samples in this order:

| Code | Condition |
| --- | --- |
| `battery_nearly_full` | SoC is at least 80% and received power is below 70% of offered power. |
| `station_limiting_power` | Offered power dropped from the prior sample and station temperature is at least 55 °C. |
| `station_sharing_power` | Offered power dropped and another session is charging at the same charge point. |
| `null` | No condition matched or the evidence is unavailable. |
