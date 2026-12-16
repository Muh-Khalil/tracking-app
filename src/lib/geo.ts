// Geometry helpers, Kalman smoothing, GPS cleaning, stops and trips.
export const R_EARTH = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number) {
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(a));
}

/**
 * Constant-velocity Kalman filter on a local flat-earth projection (metres).
 * Measurement noise comes from each fix's reported accuracy.
 */
export class Kalman2D {
  private x = [0, 0, 0, 0]; // east, north, ve, vn
  private P = [[1e6, 0, 0, 0], [0, 1e6, 0, 0], [0, 0, 100, 0], [0, 0, 0, 100]];
  private t = 0; private lat0 = 0; private lon0 = 0; private ready = false;
  constructor(private q = 0.5) {} // process noise (m/s^2); tune on known routes (NFR5)

  update(lat: number, lon: number, accuracy: number, ts: number): [number, number] {
    if (!this.ready) {
      this.lat0 = lat; this.lon0 = lon; this.t = ts; this.ready = true;
      this.x = [0, 0, 0, 0];
      const r = accuracy ** 2;
      this.P = [[r, 0, 0, 0], [0, r, 0, 0], [0, 0, 25, 0], [0, 0, 0, 25]];
      return [lat, lon];
    }
    const dt = Math.max(0.001, (ts - this.t) / 1000); this.t = ts;
    // predict
    const F = [[1, 0, dt, 0], [0, 1, 0, dt], [0, 0, 1, 0], [0, 0, 0, 1]];
    const q = this.q ** 2, dt2 = dt * dt, dt3 = dt2 * dt / 2, dt4 = dt2 * dt2 / 4;
    const Q = [[dt4 * q, 0, dt3 * q, 0], [0, dt4 * q, 0, dt3 * q], [dt3 * q, 0, dt2 * q, 0], [0, dt3 * q, 0, dt2 * q]];
    this.x = mulV(F, this.x);
    this.P = add(mul(mul(F, this.P), tr(F)), Q);
    // measure (H picks position)
    const [ze, zn] = this.toXY(lat, lon);
    const r = Math.max(accuracy, 1) ** 2;
    const S = [[this.P[0][0] + r, this.P[0][1]], [this.P[1][0], this.P[1][1] + r]];
    const det = S[0][0] * S[1][1] - S[0][1] * S[1][0];
    const Si = [[S[1][1] / det, -S[0][1] / det], [-S[1][0] / det, S[0][0] / det]];
    const K = this.P.map((row) => [row[0] * Si[0][0] + row[1] * Si[1][0], row[0] * Si[0][1] + row[1] * Si[1][1]]);
    const y = [ze - this.x[0], zn - this.x[1]];
    this.x = this.x.map((v, i) => v + K[i][0] * y[0] + K[i][1] * y[1]);
    const KH = K.map((k) => [k[0], k[1], 0, 0]);
    this.P = mul(sub(I4(), KH), this.P);
    return this.toLatLon(this.x[0], this.x[1]);
  }
  private toXY(lat: number, lon: number): [number, number] {
    return [rad(lon - this.lon0) * R_EARTH * Math.cos(rad(this.lat0)), rad(lat - this.lat0) * R_EARTH];
  }
  private toLatLon(e: number, n: number): [number, number] {
    return [this.lat0 + (n / R_EARTH) * 180 / Math.PI, this.lon0 + (e / (R_EARTH * Math.cos(rad(this.lat0)))) * 180 / Math.PI];
  }
}
type M = number[][];
const I4 = (): M => [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
const tr = (a: M): M => a[0].map((_, j) => a.map((r) => r[j]));
const mul = (a: M, b: M): M => a.map((r) => b[0].map((_, j) => r.reduce((s, v, k) => s + v * b[k][j], 0)));
const mulV = (a: M, v: number[]) => a.map((r) => r.reduce((s, x, k) => s + x * v[k], 0));
const add = (a: M, b: M): M => a.map((r, i) => r.map((v, j) => v + b[i][j]));
const sub = (a: M, b: M): M => a.map((r, i) => r.map((v, j) => v - b[i][j]));

/** Plan's GPS cleaning: accuracy, duplicate timestamps, impossible jumps (> 70 m/s). */
export function acceptFix(prev: { lat: number; lon: number; ts: number } | null,
  fix: { lat: number; lon: number; ts: number; accuracy: number }, maxAccuracy: number) {
  if (fix.accuracy > maxAccuracy) return 'accuracy';
  if (prev) {
    if (fix.ts <= prev.ts) return 'duplicate';
    const v = haversine(prev.lat, prev.lon, fix.lat, fix.lon) / ((fix.ts - prev.ts) / 1000);
    if (v > 70) return 'jump';
  }
  return null;
}

export interface Pt { ts: number; lat: number; lon: number }
export interface Stop { start: number; end: number; lat: number; lon: number }
export interface Trip { start: number; end: number; distanceM: number; from: Stop | null; to: Stop | null; points: number }

/**
 * Stop: stays within `radiusM` (50 m) for at least `minMs` (3 min).
 * Trip: everything between two stops (or the edges of the day).
 */
export function detectStopsTrips(pts: Pt[], radiusM = 50, minMs = 3 * 60_000) {
  const stops: Stop[] = [];
  let i = 0;
  while (i < pts.length) {
    let j = i + 1, sLat = pts[i].lat, sLon = pts[i].lon, n = 1;
    while (j < pts.length && haversine(sLat / n, sLon / n, pts[j].lat, pts[j].lon) <= radiusM) {
      sLat += pts[j].lat; sLon += pts[j].lon; n++; j++;
    }
    if (pts[j - 1].ts - pts[i].ts >= minMs) {
      stops.push({ start: pts[i].ts, end: pts[j - 1].ts, lat: sLat / n, lon: sLon / n });
      i = j;
    } else i++;
  }
  const trips: Trip[] = [];
  const bounds = [{ end: -Infinity, stop: null as Stop | null }, ...stops.map((s) => ({ end: s.end, stop: s }))];
  for (let k = 0; k < bounds.length; k++) {
    const from = bounds[k], nextStop = stops[k] ?? null; // stops[k] is the stop after bounds[k]
    const startT = from.end, endT = nextStop ? nextStop.start : Infinity;
    const seg = pts.filter((p) => p.ts >= startT && p.ts <= endT);
    if (seg.length < 2) continue;
    let d = 0;
    for (let m = 1; m < seg.length; m++) d += haversine(seg[m - 1].lat, seg[m - 1].lon, seg[m].lat, seg[m].lon);
    if (d < radiusM) continue;
    trips.push({ start: seg[0].ts, end: seg[seg.length - 1].ts, distanceM: d, from: from.stop, to: nextStop, points: seg.length });
  }
  return { stops, trips };
}
