"use client";

import { useMemo, useState, type MouseEvent } from "react";
import Image from "next/image";

export type MapPoint = { latitude: number; longitude: number };

const TILE_SIZE = 256;
const ZOOM = 12;

function project({ latitude, longitude }: MapPoint) {
  const scale = 2 ** ZOOM;
  const sin = Math.sin((Math.max(-85.0511, Math.min(85.0511, latitude)) * Math.PI) / 180);
  return {
    x: ((longitude + 180) / 360) * scale,
    y: ((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale),
  };
}

function unproject(x: number, y: number): MapPoint {
  const scale = 2 ** ZOOM;
  return {
    longitude: (x / scale) * 360 - 180,
    latitude: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / scale))) * 180) / Math.PI,
  };
}

export function LocationPicker({ center, selected, onSelect }: { center: MapPoint; selected?: MapPoint; onSelect: (point: MapPoint) => void }) {
  const [mapCenter, setMapCenter] = useState(center);
  const tiles = useMemo(() => {
    const point = project(mapCenter);
    const pixelX = point.x * TILE_SIZE;
    const pixelY = point.y * TILE_SIZE;
    const startX = Math.floor((pixelX - 480) / TILE_SIZE);
    const startY = Math.floor((pixelY - 260) / TILE_SIZE);
    const max = 2 ** ZOOM;
    return Array.from({ length: 20 }, (_, index) => {
      const col = index % 5;
      const row = Math.floor(index / 5);
      const x = startX + col;
      const y = startY + row;
      return { key: `${x}-${y}`, url: `https://tile.openstreetmap.org/${ZOOM}/${((x % max) + max) % max}/${y}.png`, left: x * TILE_SIZE - pixelX + 480, top: y * TILE_SIZE - pixelY + 260, visible: y >= 0 && y < max };
    });
  }, [mapCenter]);
  const marker = selected ? (() => {
    const centerPoint = project(mapCenter);
    const selectedPoint = project(selected);
    return { left: 50 + ((selectedPoint.x - centerPoint.x) * TILE_SIZE / 320) * 100, top: 50 + ((selectedPoint.y - centerPoint.y) * TILE_SIZE / 190) * 100 };
  })() : null;

  function choosePoint(event: MouseEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("button")) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const centerPoint = project(mapCenter);
    const x = centerPoint.x + (event.clientX - rect.left - rect.width / 2) / TILE_SIZE;
    const y = centerPoint.y + (event.clientY - rect.top - rect.height / 2) / TILE_SIZE;
    onSelect(unproject(x, y));
  }

  function pan(latitudeDelta: number, longitudeDelta: number) {
    setMapCenter((current) => ({ latitude: Math.max(-85, Math.min(85, current.latitude + latitudeDelta)), longitude: Math.max(-180, Math.min(180, current.longitude + longitudeDelta)) }));
  }

  return (
    <div>
      <div onClick={choosePoint} onKeyDown={(event) => { if (event.key === "Enter") onSelect(mapCenter); }} role="button" tabIndex={0} aria-label="Choose a location on the map" className="relative h-[190px] cursor-crosshair overflow-hidden rounded-2xl border border-[#D5DDD2] bg-[#E5EADF] focus-visible:outline-2 focus-visible:outline-[#2D7B1E]">
        {tiles.map((tile) => tile.visible && <Image key={tile.key} src={tile.url} alt="" width={TILE_SIZE} height={TILE_SIZE} unoptimized draggable={false} className="pointer-events-none absolute max-w-none select-none" style={{ left: `calc(50% + ${tile.left - 480}px)`, top: `calc(50% + ${tile.top - 260}px)`, width: TILE_SIZE, height: TILE_SIZE }} />)}
        {marker && <span aria-hidden="true" className="pointer-events-none absolute z-10 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-[#A4CB20] shadow-[0_1px_8px_rgba(0,0,0,.45)]" style={{ left: `${marker.left}%`, top: `${marker.top}%` }} />}
        <div className="absolute right-2 top-2 z-20 grid grid-cols-3 gap-1 rounded-xl border border-white/75 bg-white/85 p-1 shadow backdrop-blur">
          <span />
          <button type="button" aria-label="Pan map north" onClick={() => pan(0.03, 0)} className="grid size-8 place-items-center rounded-lg text-sm font-bold text-[#243522] hover:bg-[#EEF3E8]">↑</button>
          <span />
          <button type="button" aria-label="Pan map west" onClick={() => pan(0, -0.03)} className="grid size-8 place-items-center rounded-lg text-sm font-bold text-[#243522] hover:bg-[#EEF3E8]">←</button>
          <button type="button" aria-label="Pan map south" onClick={() => pan(-0.03, 0)} className="grid size-8 place-items-center rounded-lg text-sm font-bold text-[#243522] hover:bg-[#EEF3E8]">↓</button>
          <button type="button" aria-label="Pan map east" onClick={() => pan(0, 0.03)} className="grid size-8 place-items-center rounded-lg text-sm font-bold text-[#243522] hover:bg-[#EEF3E8]">→</button>
        </div>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[9px] text-[#7A8277]"><span>Tap the map to place the report point</span><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="text-[#566354] underline">© OpenStreetMap</a></div>
    </div>
  );
}
