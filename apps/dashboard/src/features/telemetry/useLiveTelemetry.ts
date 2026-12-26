/**
 * T252 — live samples of a running session over the T249 WebSocket
 * (`/api/{operator|admin}/v1/sessions/{id}/telemetry`, docs/api/session-telemetry.md).
 *
 * The socket gets the access token and a cursor in its first message; the CSMS re-checks the
 * token on every poll and closes with 1008 when it expires or access is gone. So:
 * - every batch moves the cursor, and a reconnect sends it, so nothing is received twice;
 * - a dropped connection retries with a growing delay (1 s … 15 s);
 * - a 1008 close with an access token about to expire renews it first (`renewAccessToken`, the
 *   same single refresh as the HTTP calls), then reconnects; otherwise access is really denied.
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'react-redux';
import type { LiveTelemetrySample } from '@powerme/shared';
import { useRenewAccessTokenMutation, type SessionScope } from '../../core/api/api';
import type { AuthState } from '../../core/auth/authSlice';
import { env } from '../../core/config/env';

export type LiveStatus = 'off' | 'connecting' | 'live' | 'reconnecting' | 'denied';

const MAX_DELAY_MS = 15_000;
/** A token this close to its expiry is renewed before (re)connecting. */
const RENEW_MARGIN_MS = 30_000;

const isSampleId = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value);

function isSample(value: unknown): value is LiveTelemetrySample {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    isSampleId(row.id) &&
    typeof row.cp_timestamp === 'string' &&
    typeof row.received_at === 'string' &&
    typeof row.measurand === 'string' &&
    (typeof row.value === 'string' || typeof row.value === 'number') &&
    (row.unit === null || typeof row.unit === 'string') &&
    (row.phase === null || typeof row.phase === 'string') &&
    typeof row.replayed === 'boolean' &&
    (row.message_log_id === null || isSampleId(row.message_log_id)) &&
    (row.power_limit_reason === null ||
      row.power_limit_reason === 'battery_nearly_full' ||
      row.power_limit_reason === 'station_limiting_power' ||
      row.power_limit_reason === 'station_sharing_power')
  );
}

export function telemetryUrl(scope: SessionScope, id: string, loc: Location = window.location) {
  const proto = loc.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${loc.host}${env.apiBase}/${scope}/v1/sessions/${id}/telemetry`;
}

export function useLiveTelemetry({
  scope,
  id,
  after,
  enabled,
  onSamples,
}: {
  scope: SessionScope;
  id: string;
  /** Cursor of the history already shown; null = history not loaded yet (wait). */
  after: string | null;
  enabled: boolean;
  onSamples: (samples: LiveTelemetrySample[]) => void;
}): LiveStatus {
  const store = useStore<{ auth: AuthState }>();
  const [renew] = useRenewAccessTokenMutation();
  const [status, setStatus] = useState<LiveStatus>('off');
  const handler = useRef(onSamples);
  handler.current = onSamples;
  // The cursor survives reconnects but restarts from the history when that changes.
  const cursor = useRef(after);
  useEffect(() => {
    cursor.current = after;
  }, [after]);

  useEffect(() => {
    if (!enabled || after === null) {
      setStatus('off');
      return;
    }
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let stopped = false;

    const expiring = () => {
      const { expiresAt } = store.getState().auth;
      return expiresAt !== null && expiresAt - Date.now() < RENEW_MARGIN_MS;
    };
    const retry = () => {
      if (stopped) return;
      setStatus('reconnecting');
      const delay = Math.min(MAX_DELAY_MS, 1000 * 2 ** attempt);
      attempt += 1;
      timer = setTimeout(() => void connect(), delay);
    };
    const connect = async () => {
      if (stopped) return;
      if (expiring()) {
        const r = await renew();
        if (stopped) return;
        if ('error' in r) {
          setStatus('denied');
          return;
        }
      }
      const token = store.getState().auth.token;
      if (!token) {
        setStatus('denied');
        return;
      }
      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      const socket = new WebSocket(telemetryUrl(scope, id));
      ws = socket;
      socket.onopen = () => {
        if (stopped || ws !== socket) return;
        socket.send(JSON.stringify({ token, after: cursor.current ?? '0' }));
      };
      socket.onmessage = (e) => {
        if (stopped || ws !== socket) return;
        let msg: { type?: unknown; cursor?: unknown; samples?: unknown } | null;
        try {
          msg = JSON.parse(String(e.data));
        } catch {
          return;
        }
        if (
          msg?.type !== 'telemetry' ||
          !isSampleId(msg.cursor) ||
          !Array.isArray(msg.samples) ||
          msg.samples.length === 0 ||
          msg.samples.length > 256 ||
          !msg.samples.every(isSample)
        )
          return;
        let previous = BigInt(cursor.current ?? '0');
        for (const sample of msg.samples) {
          const next = BigInt(sample.id);
          if (next <= previous) return;
          previous = next;
        }
        if (msg.samples.at(-1)?.id !== msg.cursor) return;
        cursor.current = msg.cursor;
        attempt = 0;
        setStatus('live');
        handler.current(msg.samples);
      };
      socket.onclose = (e) => {
        if (stopped || ws !== socket) return;
        ws = null;
        if (e.code === 1008) {
          // Expired token: renew and reconnect; anything else is a real refusal.
          if (expiring() && attempt < 3) {
            attempt += 1;
            void connect();
          } else setStatus('denied');
          return;
        }
        retry();
      };
    };
    void connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      if (ws) {
        ws.onclose = null;
        ws.close(1000);
      }
    };
  }, [enabled, after === null, scope, id, renew, store]); // eslint-disable-line react-hooks/exhaustive-deps

  return status;
}
