import { describe, it, expect } from 'vitest';
import { Resampler, WindowBuilder, MajorityVote, motionToSample, type Sample } from '../src/lib/windowing';
import { Kalman2D, detectStopsTrips, haversine, acceptFix } from '../src/lib/geo';

describe('resampler + windows', () => {
  it('turns ~60 Hz events into 50 Hz samples and 128-sample windows every 64', () => {
    const wins: number[] = []; let n = 0;
    const wb = new WindowBuilder((w) => wins.push(w.length));
    const rs = new Resampler((t, s) => { n++; wb.push(t, s); });
    for (let t = 0; t <= 10_000; t += 16.7) rs.push(t, [0, 1, 0, 0, 0, 0]);
    expect(n).toBeGreaterThanOrEqual(499); expect(n).toBeLessThanOrEqual(501); // 10 s * 50 Hz
    expect(wins.every((l) => l === 128)).toBe(true);
    expect(wins.length).toBe(Math.floor((n - 128) / 64) + 1);
  });
  it('interpolates linearly', () => {
    const out: Sample[] = []; const rs = new Resampler((_, s) => out.push(s));
    rs.push(0, [0, 0, 0, 0, 0, 0]); rs.push(40, [4, 0, 0, 0, 0, 0]);
    expect(out.map((s) => s[0])).toEqual([0, 2, 4]);
  });
  it('converts units to g and rad/s', () => {
    const s = motionToSample({ accelerationIncludingGravity: { x: 0, y: 9.80665, z: 0 }, rotationRate: { alpha: 180, beta: 0, gamma: 0 } })!;
    expect(s[1]).toBeCloseTo(1); expect(s[5]).toBeCloseTo(Math.PI);
  });
  it('majority vote smooths flicker', () => {
    const v = new MajorityVote(5);
    ['walking', 'walking', 'sitting', 'walking'].forEach((l) => v.push(l));
    expect(v.push('sitting')).toBe('walking');
  });
});

describe('geo', () => {
  it('haversine ~111 km per degree of latitude', () => { expect(haversine(0, 0, 1, 0)).toBeCloseTo(111195, -2); });
  it('rejects bad fixes', () => {
    expect(acceptFix(null, { lat: 0, lon: 0, ts: 1, accuracy: 50 }, 30)).toBe('accuracy');
    expect(acceptFix({ lat: 0, lon: 0, ts: 0 }, { lat: 0.01, lon: 0, ts: 1000, accuracy: 5 }, 30)).toBe('jump');
  });
  it('kalman reduces noise on a straight walk (1 Hz fixes)', () => {
    const k = new Kalman2D(); let errRaw = 0, errK = 0;
    for (let i = 0; i < 200; i++) {
      const tLat = 51 + i * 1.4 / 111320, n = (Math.random() * 2 - 1) * 10 / 111320;
      const [sl] = k.update(tLat + n, 0, 10, i * 1000);
      if (i > 20) { errRaw += Math.abs(n) * 111320; errK += Math.abs(sl - tLat) * 111320; }
    }
    expect(errK).toBeLessThan(errRaw * 0.75);
  });
  it('finds a stop between two trips', () => {
    const pts = []; let t = 0;
    for (let i = 0; i < 60; i++) pts.push({ ts: (t += 5000), lat: 51 + i * 0.0001, lon: 0 });      // walk 5 min
    for (let i = 0; i < 60; i++) pts.push({ ts: (t += 5000), lat: 51.006, lon: 0 });                // stay 5 min
    for (let i = 0; i < 60; i++) pts.push({ ts: (t += 5000), lat: 51.006 + i * 0.0001, lon: 0 });   // walk 5 min
    const { stops, trips } = detectStopsTrips(pts);
    expect(stops.length).toBe(1); expect(trips.length).toBe(2);
  });
});
