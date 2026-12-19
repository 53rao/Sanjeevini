"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from "react";

type FieldPoint = {
  id: string;
  species: string;
  latitude: number;
  longitude: number;
  createdAt: string;
  status: string;
};
type DensityCell = { latitude: number; longitude: number; count: number; month: string };
type Props = {
  points: FieldPoint[];
  density: DensityCell[];
  onSelect: (point: FieldPoint) => void;
  center?: Center;
};
type Center = { latitude: number; longitude: number };

const TILE_SIZE = 256;
const START: Center = { latitude: 12.87, longitude: 74.85 };

function world(point: Center, zoom: number) {
  const scale = TILE_SIZE * 2 ** zoom;
  const sin = Math.sin((Math.max(-85.05112878, Math.min(85.05112878, point.latitude)) * Math.PI) / 180);
  return {
    x: ((point.longitude + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

function fromWorld(x: number, y: number, zoom: number): Center {
  const scale = TILE_SIZE * 2 ** zoom;
  return {
    longitude: (x / scale) * 360 - 180,
    latitude: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / scale))) * 180) / Math.PI,
  };
}

function color(status: string) {
  if (status === "auto") return "#304F3D";
  if (status === "reviewed") return "#A6C936";
  return "#C28D38";
}

export function FieldMap({ points, density, onSelect, center: requestedCenter }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; centerX: number; centerY: number; moved: boolean } | null>(null);
  const [center, setCenter] = useState(requestedCenter ?? START);
  const [zoom, setZoom] = useState(12);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [month, setMonth] = useState("all");
  const [showDensity, setShowDensity] = useState(false);

  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);

  const months = useMemo(() => [...new Set(points.map((point) => point.createdAt.slice(0, 7)).filter((value) => /^\d{4}-\d{2}$/.test(value)))].sort().reverse(), [points]);
  const visiblePoints = useMemo(() => points.filter((point) => month === "all" || point.createdAt.startsWith(month)), [month, points]);
  const visibleDensity = useMemo(() => density.filter((cell) => month === "all" || cell.month === month), [density, month]);
  const mapCenter = world(center, zoom);
  const tileList = useMemo(() => {
    if (!size.width || !size.height) return [];
    const startX = Math.floor((mapCenter.x - size.width / 2) / TILE_SIZE);
    const startY = Math.floor((mapCenter.y - size.height / 2) / TILE_SIZE);
    const endX = Math.floor((mapCenter.x + size.width / 2) / TILE_SIZE);
    const endY = Math.floor((mapCenter.y + size.height / 2) / TILE_SIZE);
    const limit = 2 ** zoom;
    const tiles = [];
    for (let y = startY; y <= endY; y++) {
      for (let x = startX; x <= endX; x++) {
        if (y < 0 || y >= limit) continue;
        tiles.push({
          key: `${zoom}/${x}/${y}`,
          url: `https://tile.openstreetmap.org/${zoom}/${((x % limit) + limit) % limit}/${y}.png`,
          left: x * TILE_SIZE - mapCenter.x + size.width / 2,
          top: y * TILE_SIZE - mapCenter.y + size.height / 2,
        });
      }
    }
    return tiles;
  }, [mapCenter.x, mapCenter.y, size.height, size.width, zoom]);

  function position(point: Center) {
    const projected = world(point, zoom);
    return { left: projected.x - mapCenter.x + size.width / 2, top: projected.y - mapCenter.y + size.height / 2 };
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("button,select,a")) return;
    const projected = world(center, zoom);
    drag.current = { x: event.clientX, y: event.clientY, centerX: projected.x, centerY: projected.y, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    const dx = event.clientX - drag.current.x;
    const dy = event.clientY - drag.current.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.current.moved = true;
    setCenter(fromWorld(drag.current.centerX - dx, drag.current.centerY - dy, zoom));
  }

  function onPointerUp() { drag.current = null; }

  function changeZoom(delta: number) {
    setZoom((current) => Math.max(8, Math.min(17, current + delta)));
  }

  function onWheel(event: WheelEvent<HTMLDivElement>) {
    if (event.deltaY < 0) changeZoom(1);
    if (event.deltaY > 0) changeZoom(-1);
  }

  return (
    <div
      ref={container}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
      className="absolute inset-0 touch-none cursor-grab overflow-hidden bg-[#E6E9DF] active:cursor-grabbing"
      aria-label="OpenStreetMap field sightings map"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- dynamic OSM tiles are third-party map tiles, not app-owned images. */}
      {tileList.map((tile) => <img key={tile.key} src={tile.url} alt="" draggable={false} className="pointer-events-none absolute max-w-none select-none" style={{ left: tile.left, top: tile.top, width: TILE_SIZE, height: TILE_SIZE }} />)}
      {showDensity && visibleDensity.map((cell) => {
        const point = position(cell);
        if (point.left < -35 || point.top < -35 || point.left > size.width + 35 || point.top > size.height + 35) return null;
        const diameter = Math.min(68, 24 + Math.log2(cell.count + 1) * 12);
        return <div key={`${cell.month}-${cell.latitude}-${cell.longitude}`} className="pointer-events-none absolute z-[5] grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-[#445A38]/40 bg-[#A9C75B]/55 text-[10px] font-bold text-[#24351F]" style={{ left: point.left, top: point.top, width: diameter, height: diameter }}>{cell.count}</div>;
      })}
      {!showDensity && visiblePoints.map((point) => {
        const positionOnMap = position(point);
        if (positionOnMap.left < -28 || positionOnMap.top < -28 || positionOnMap.left > size.width + 28 || positionOnMap.top > size.height + 28) return null;
        return <button
          key={point.id}
          type="button"
          title={`${point.species} · ${point.status}`}
          aria-label={`View ${point.species} report`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => { if (!drag.current?.moved) onSelect(point); }}
          className="absolute z-10 grid size-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-[3px] border-white text-[10px] font-bold text-white shadow-[0_2px_8px_rgba(0,0,0,.35)] transition hover:z-20 hover:scale-110"
          style={{ left: positionOnMap.left, top: positionOnMap.top, backgroundColor: color(point.status) }}
        >
          <span className="size-2 rounded-full bg-white" />
        </button>;
      })}

      <div className="absolute right-4 top-4 z-20 flex flex-wrap items-center justify-end gap-2 sm:right-6 sm:top-6">
        <select value={month} onChange={(event) => setMonth(event.target.value)} aria-label="Filter map by month" className="h-11 max-w-36 rounded-full border border-white/70 bg-white/90 px-4 text-xs font-semibold text-[#24351F] shadow-md backdrop-blur-xl outline-none focus-visible:ring-2 focus-visible:ring-[#6F873F]">
          <option value="all">All months</option>
          {months.map((value) => <option key={value} value={value}>{new Date(`${value}-01T00:00:00`).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</option>)}
        </select>
        <button type="button" aria-pressed={showDensity} onClick={() => setShowDensity((current) => !current)} className={`h-11 rounded-full px-4 text-xs font-semibold shadow-md backdrop-blur-xl transition ${showDensity ? "bg-[#304F3D] text-white" : "border border-white/70 bg-white/90 text-[#24351F]"}`}>{showDensity ? "Show pins" : "Density"}</button>
        <div className="grid overflow-hidden rounded-full border border-white/70 bg-white/90 shadow-md backdrop-blur-xl">
          <button type="button" aria-label="Zoom in" onClick={() => changeZoom(1)} className="grid size-10 place-items-center text-lg text-[#24351F] hover:bg-[#F1F4ED]">+</button>
          <button type="button" aria-label="Zoom out" onClick={() => changeZoom(-1)} className="grid size-10 place-items-center border-t border-[#E4E8DF] text-lg text-[#24351F] hover:bg-[#F1F4ED]">−</button>
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-4 right-4 z-20 rounded-md bg-white/85 px-2 py-1 text-[10px] text-[#364333] shadow-sm backdrop-blur sm:bottom-6 sm:right-6">
        © <a className="pointer-events-auto underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>
      </div>
    </div>
  );
}
