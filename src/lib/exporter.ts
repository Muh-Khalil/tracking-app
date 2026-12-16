// Export (CSV / JSON) and storage usage helpers.
import { dumpAll } from './db';

const esc = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const iso = (t: number) => new Date(t).toISOString();
function csv(header: string[], rows: unknown[][]) { return [header.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n'); }

export async function buildExports() {
  const d = await dumpAll();
  return {
    json: JSON.stringify({ app: 'trackapp', exportedAt: new Date().toISOString(), units: { accel: 'g', gyro: 'rad/s', speed: 'm/s' }, ...d }, null, 1),
    points: csv(['time_utc', 'ts_ms', 'session', 'lat', 'lon', 'accuracy_m', 'speed_mps', 'lat_smoothed', 'lon_smoothed'],
      d.points.map((p) => [iso(p.ts), p.ts, p.sessionId, p.lat, p.lon, p.accuracy, p.speed, p.slat, p.slon])),
    activities: csv(['start_utc', 'end_utc', 'session', 'label', 'avg_confidence', 'windows'],
      d.activities.map((a) => [iso(a.start), iso(a.end), a.sessionId, a.label, a.conf.toFixed(3), a.n])),
    // Recording mode -> one row per 50 Hz sample, ready for the training pipeline
    recordings: csv(['ts_ms', 'session', 'label', 'ax_g', 'ay_g', 'az_g', 'gx_rads', 'gy_rads', 'gz_rads'],
      d.recordings.flatMap((r) => r.samples.map((s) => [s[0], r.sessionId, r.label, ...s.slice(1)]))),
    counts: { points: d.points.length, activities: d.activities.length, recordings: d.recordings.length },
  };
}

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function storageUse(): Promise<{ usage: number; quota: number } | null> {
  try { const e = await navigator.storage?.estimate?.(); return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null; } catch { return null; }
}

export function fmtBytes(n: number) { return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`; }
export function fmtDur(ms: number) { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; }
export function fmtDist(m: number) { return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`; }
export function fmtTime(t: number) { return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
