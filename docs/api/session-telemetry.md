# Session telemetry (T249)

Connect with WebSocket to `/api/{driver|operator|admin}/v1/sessions/{id}/telemetry`.
Use WSS through the existing HTTPS proxy. Send `{"token":"<access JWT>","after":"0"}`
within five seconds of opening the socket. Tokens and cursors are strings.

- Driver sees their own session. Admin sees every session. Operator uses the current site assignment.
- The server sends `{"type":"telemetry","cursor":"123","samples":[...]}` in ascending sample ID order.
  Save the most recent processed cursor and send it as `after` when reconnecting. Reconnect with a
  fresh JWT after token expiry. Close code 1008 indicates access or subscription rejection.
- Samples carry the stored value and unit, CP and CSMS timestamps, the replay flag and
  `message_log_id` from the OCPP frame. Older samples can have a null frame ID.
- `power_limit_reason` is a heuristic on live aggregate power samples. Missing evidence yields
  null. Thermal detection uses the simulator's default threshold (55 °C).
- The simulator defaults to a 10-second sampling interval. Physical charger settings and supported
  measurands depend on the charger. CSMS tails committed samples every two seconds while subscribed.
