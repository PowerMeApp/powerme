/**
 * "Chọn trên bản đồ" in "Tạo trạm" (T173). A small map made of Vietmap's raster tiles (dark style
 * `dm`, same key as the screen 18 map), drawn with plain <img> elements: no WebGL, so it also works
 * on machines where the Vietmap GL map cannot start (virtual machines, software rendering).
 *
 * Drag to move, the + / − buttons or a double click to zoom, a click drops the station's pin; the
 * pin's position fills the Vĩ độ / Kinh độ fields (6 decimals) and typed coordinates move the pin.
 * Keyboard: arrows move the map, + / − zoom, Enter drops the pin at the centre.
 * Web Mercator maths as in every slippy map (256 px tiles).
 *
 * Without `onPick` it only shows the pin (station page "Thông tin" tile): drag and zoom still work,
 * a click drops nothing.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { MapFailure } from '../chargePoints/ChargePointMap';

export interface SiteLocationPickerProps {
  tileKey: string;
  /** The coordinates in the form, when both are valid numbers. */
  value: { latitude: number; longitude: number } | null;
  /** A click or Enter: 6 decimals (about 10 cm). Leave out for a map that only shows the pin. */
  onPick?: (latitude: number, longitude: number) => void;
  /** Accessible name of a map that only shows the pin. */
  label?: string;
  onError: (reason: MapFailure) => void;
}

const TILE = 256;
const MIN_ZOOM = 5;
const MAX_ZOOM = 18;
/** Ho Chi Minh City when no coordinates are typed yet. */
const START = { latitude: 10.78, longitude: 106.7 };
const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** Longitude / latitude → world pixels at `zoom`. */
export function project(lat: number, lng: number, zoom: number) {
  const size = TILE * 2 ** zoom;
  const s = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * size,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size,
  };
}

/** World pixels at `zoom` → latitude / longitude. */
export function unproject(x: number, y: number, zoom: number) {
  const size = TILE * 2 ** zoom;
  const lng = (x / size) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) * 180) / Math.PI;
  return { latitude: lat, longitude: lng };
}

const tileUrl = (key: string, z: number, x: number, y: number) =>
  `https://maps.vietmap.vn/api/dm/${z}/${x}/${y}.png?apikey=${encodeURIComponent(key)}`;

export default function SiteLocationPicker({
  tileKey,
  value,
  onPick,
  onError,
  label,
}: SiteLocationPickerProps) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 320 });
  const [zoom, setZoom] = useState(value ? 16 : 12);
  const [center, setCenter] = useState(value ?? START);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(
    null,
  );
  const failedTiles = useRef(0);
  const loadedTiles = useRef(0);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth || 600, h: el.clientHeight || 320 });
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  // Typed coordinates move the view to the pin; a pin dropped on the map leaves the view alone.
  const lastValue = useRef(value);
  const picked = useRef<{ latitude: number; longitude: number } | null>(null);
  useEffect(() => {
    const same = (a: typeof value, b: typeof value) =>
      !!a && !!b && a.latitude === b.latitude && a.longitude === b.longitude;
    if (value && !same(value, lastValue.current) && !same(value, picked.current)) setCenter(value);
    lastValue.current = value;
  }, [value]);

  const c = project(center.latitude, center.longitude, zoom);
  const left = c.x - size.w / 2;
  const top = c.y - size.h / 2;
  const count = 2 ** zoom;
  const tiles: { key: string; x: number; y: number; src: string }[] = [];
  for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + size.h) / TILE); ty++) {
    if (ty < 0 || ty >= count) continue;
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + size.w) / TILE); tx++) {
      const wx = ((tx % count) + count) % count;
      tiles.push({
        key: `${zoom}/${tx}/${ty}`,
        x: tx * TILE - left,
        y: ty * TILE - top,
        src: tileUrl(tileKey, zoom, wx, ty),
      });
    }
  }
  const pin = value ? project(value.latitude, value.longitude, zoom) : null;

  const zoomTo = (z: number) => setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z)));
  const pickAt = (px: number, py: number) => {
    if (!onPick) return;
    const p = unproject(left + px, top + py, zoom);
    picked.current = { latitude: round(p.latitude), longitude: round(p.longitude) };
    onPick(picked.current.latitude, picked.current.longitude);
  };
  const panBy = (dx: number, dy: number) => setCenter(unproject(c.x + dx, c.y + dy, zoom));

  function down(e: PointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('button')) return;
    drag.current = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
    if (d.moved) setCenter(unproject(d.cx - dx, d.cy - dy, zoom));
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const r = e.currentTarget.getBoundingClientRect();
    pickAt(e.clientX - r.left, e.clientY - r.top);
  }
  function key(e: KeyboardEvent<HTMLDivElement>) {
    const step = 80;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (moves[e.key]) panBy(...moves[e.key]!);
    else if (e.key === '+' || e.key === '=') zoomTo(zoom + 1);
    else if (e.key === '-') zoomTo(zoom - 1);
    else if (e.key === 'Enter' && onPick) pickAt(size.w / 2, size.h / 2);
    else return;
    e.preventDefault();
  }

  return (
    <div
      ref={box}
      className="site-picker-map"
      data-mode={onPick ? 'pick' : 'view'}
      role="application"
      tabIndex={0}
      aria-label={
        onPick
          ? 'Bản đồ chọn vị trí trạm. Bấm để đặt ghim; kéo để di chuyển; phím mũi tên di chuyển, + và − phóng to thu nhỏ, Enter đặt ghim ở giữa.'
          : `${label ?? 'Vị trí trạm'}. Kéo hoặc phím mũi tên để di chuyển, + và − phóng to thu nhỏ.`
      }
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={() => zoomTo(zoom + 1)}
      onKeyDown={key}
    >
      {tiles.map((t) => (
        <img
          key={t.key}
          className="site-picker-tile"
          src={t.src}
          alt=""
          draggable={false}
          style={{ left: t.x, top: t.y }}
          onLoad={() => {
            loadedTiles.current++;
          }}
          onError={() => {
            // A wrong key or no network fails every tile: say so once nothing has loaded.
            if (++failedTiles.current >= 3 && loadedTiles.current === 0) onError('load');
          }}
        />
      ))}
      {pin && (
        <span
          className="site-picker-pin"
          style={{ left: pin.x - left, top: pin.y - top }}
          aria-hidden="true"
        />
      )}
      <div className="site-picker-zoom">
        <button type="button" aria-label="Phóng to" onClick={() => zoomTo(zoom + 1)}>
          +
        </button>
        <button type="button" aria-label="Thu nhỏ" onClick={() => zoomTo(zoom - 1)}>
          −
        </button>
      </div>
      <span className="site-picker-credit">© Vietmap</span>
    </div>
  );
}
