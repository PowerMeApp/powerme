/**
 * The map under Vĩ độ / Kinh độ in "Tạo trạm" and "Sửa trạm" (T173). A small map made of Vietmap's raster tiles (dark style
 * `dm`, same key as the screen 18 map), drawn with plain <img> elements: no WebGL, so it also works
 * on machines where the Vietmap GL map cannot start (virtual machines, software rendering).
 *
 * Drag to move; the + / − buttons or a double click (around the cursor) to zoom;
 * a click drops the station's pin and the pin can be dragged. The pin's position fills the
 * Vĩ độ / Kinh độ fields (6 decimals) and typed coordinates move the pin.
 * Keyboard: arrows move the map, Shift + arrows move the pin, + / − zoom, Enter drops the pin at
 * the centre. Web Mercator maths as in every slippy map (256 px tiles).
 *
 * Without `onPick` it only shows the pin (station page "Thông tin" tile): drag and zoom still work,
 * a click drops nothing and the pin stays put.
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
type Point = { latitude: number; longitude: number };

/**
 * The centre that keeps the point under (px, py) of a `w` × `h` view fixed when the zoom goes from
 * `from` to `to` (a double click zooms around the cursor).
 */
export function zoomAround(
  center: Point,
  from: number,
  to: number,
  px: number,
  py: number,
  w: number,
  h: number,
): Point {
  const c = project(center.latitude, center.longitude, from);
  const under = unproject(c.x - w / 2 + px, c.y - h / 2 + py, from);
  const p = project(under.latitude, under.longitude, to);
  return unproject(p.x - px + w / 2, p.y - py + h / 2, to);
}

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
  const drag = useRef<{
    x: number;
    y: number;
    cx: number;
    cy: number;
    moved: boolean;
    /** Dragging the pin, not the map. */
    pin: boolean;
  } | null>(null);
  /** The pin while it is being dragged (screen px in the view). */
  const [dragPin, setDragPin] = useState<{ x: number; y: number } | null>(null);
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

  // Typed coordinates or a picked address move the view to the pin and zoom in to street level
  // (16) so the point can be checked; a pin dropped on the map leaves the view alone.
  const lastValue = useRef(value);
  const picked = useRef<{ latitude: number; longitude: number } | null>(null);
  useEffect(() => {
    const same = (a: typeof value, b: typeof value) =>
      !!a && !!b && a.latitude === b.latitude && a.longitude === b.longitude;
    if (value && !same(value, lastValue.current) && !same(value, picked.current)) {
      setCenter(value);
      setZoom((z) => Math.max(z, 16));
    }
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

  const clampZoom = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
  const zoomTo = (z: number) => setZoom(clampZoom(z));
  /** Zoom by `by` steps keeping the point under (px, py) where it is. */
  const zoomAt = (by: number, px: number, py: number) => {
    const to = clampZoom(zoom + by);
    if (to === zoom) return;
    setCenter(zoomAround(center, zoom, to, px, py, size.w, size.h));
    setZoom(to);
  };
  const pickAt = (px: number, py: number) => {
    if (!onPick) return;
    const p = unproject(left + px, top + py, zoom);
    picked.current = { latitude: round(p.latitude), longitude: round(p.longitude) };
    onPick(picked.current.latitude, picked.current.longitude);
  };
  const panBy = (dx: number, dy: number) => setCenter(unproject(c.x + dx, c.y + dy, zoom));

  function down(e: PointerEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    const onPin = !!onPick && !!pin && !!target.closest('.site-picker-pin');
    drag.current = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y, moved: false, pin: onPin };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
    if (!d.moved) return;
    if (d.pin && pin) setDragPin({ x: pin.x - left + dx, y: pin.y - top + dy });
    else setCenter(unproject(d.cx - dx, d.cy - dy, zoom));
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.pin && dragPin) {
      setDragPin(null);
      return pickAt(dragPin.x, dragPin.y);
    }
    setDragPin(null);
    if (d.moved) return;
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
    if (moves[e.key] && e.shiftKey && onPick) {
      // Shift + arrows move the pin (from the centre when there is none yet), 10 px a press.
      const [mx, my] = moves[e.key]!;
      const at = pin ? { x: pin.x - left, y: pin.y - top } : { x: size.w / 2, y: size.h / 2 };
      pickAt(at.x + mx / 8, at.y + my / 8);
    } else if (moves[e.key]) panBy(...moves[e.key]!);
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
          ? 'Bản đồ chọn vị trí trạm. Bấm để đặt ghim, kéo ghim để dời; kéo bản đồ để di chuyển; + và − phóng to thu nhỏ; phím mũi tên di chuyển bản đồ, Shift + mũi tên dời ghim, Enter đặt ghim ở giữa.'
          : `${label ?? 'Vị trí trạm'}. Kéo hoặc phím mũi tên để di chuyển, + và − phóng to thu nhỏ.`
      }
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        drag.current = null;
        setDragPin(null);
      }}
      onDoubleClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        zoomAt(1, e.clientX - r.left, e.clientY - r.top);
      }}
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
          data-dragging={dragPin ? '' : undefined}
          style={
            dragPin ? { left: dragPin.x, top: dragPin.y } : { left: pin.x - left, top: pin.y - top }
          }
          aria-hidden="true"
        >
          {/* A drop whose tip is the point; the shadow under the tip is the span's ::after. */}
          <svg viewBox="0 0 28 38" width="28" height="38">
            <path
              d="M14 36.5C14 36.5 2 22 2 14a12 12 0 0 1 24 0c0 8-12 22.5-12 22.5z"
              style={{ fill: 'var(--teal)', stroke: 'var(--rich-black)' }}
              strokeWidth="2"
            />
            <circle cx="14" cy="14" r="4.5" fill="#fff" />
          </svg>
        </span>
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
