import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export interface Line { pts: [number, number][]; color: string; weight?: number; dashed?: boolean }
export interface Marker { at: [number, number]; color: string; radius?: number; label?: string; accuracy?: number }

interface Props { lines: Line[]; markers?: Marker[]; follow?: [number, number] | null; fit?: boolean; className?: string; empty?: string }

const DEFAULT: [number, number] = [20, 0];

export default function MapView({ lines, markers = [], follow, fit, className, empty }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef('');

  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, { zoomControl: false, attributionControl: true }).setView(DEFAULT, 2);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(m);
    L.control.zoom({ position: 'bottomright' }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current, g = layer.current; if (!m || !g) return;
    g.clearLayers();
    const all: [number, number][] = [];
    for (const ln of lines) {
      if (ln.pts.length < 2) continue;
      L.polyline(ln.pts, { color: '#ffffff', weight: (ln.weight ?? 5) + 4, opacity: 0.9 }).addTo(g);
      L.polyline(ln.pts, { color: ln.color, weight: ln.weight ?? 5, opacity: 0.95, dashArray: ln.dashed ? '4 8' : undefined, lineCap: 'round' }).addTo(g);
      all.push(...ln.pts);
    }
    for (const mk of markers) {
      if (mk.accuracy) L.circle(mk.at, { radius: mk.accuracy, color: mk.color, weight: 1, fillOpacity: 0.12 }).addTo(g);
      const c = L.circleMarker(mk.at, { radius: mk.radius ?? 8, color: '#fff', weight: 3, fillColor: mk.color, fillOpacity: 1 }).addTo(g);
      if (mk.label) c.bindTooltip(mk.label);
      all.push(mk.at);
    }
    if (fit && all.length) {
      const key = `${all.length}:${all[0]}`;
      if (key !== fitted.current) { fitted.current = key; m.fitBounds(L.latLngBounds(all).pad(0.15), { maxZoom: 17 }); }
    }
  }, [lines, markers, fit]);

  useEffect(() => {
    const m = map.current; if (!m || !follow) return;
    if (m.getZoom() < 14) m.setView(follow, 17); else m.panTo(follow, { animate: true });
  }, [follow?.[0], follow?.[1]]);

  const hasData = lines.some((l) => l.pts.length > 1) || markers.length > 0;
  return (
    <div className={`map ${className ?? ''}`}>
      <div ref={el} className="map-el" />
      {!hasData && empty && <div className="map-empty">{empty}</div>}
    </div>
  );
}
