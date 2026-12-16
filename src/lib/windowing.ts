// Resample uneven devicemotion events to exactly 50 Hz and cut 128-sample windows with 50 % overlap,
// matching UCI HAR: 128 x 6 channels [ax, ay, az, gx, gy, gz], acceleration in g, rotation in rad/s.
export const RATE_HZ = 50;
export const WINDOW = 128;
export const STEP = 64;
export const G = 9.80665;

export type Sample = [number, number, number, number, number, number];

/** Linear-interpolation resampler. Feed (time ms, values); emits samples on a fixed 20 ms grid. */
export class Resampler {
  private prevT = -1; private prev: Sample | null = null; private next = -1;
  constructor(private onSample: (t: number, s: Sample) => void, private periodMs = 1000 / RATE_HZ) {}
  push(t: number, v: Sample) {
    if (this.prev === null || t <= this.prevT) {
      if (this.prev === null) { this.next = t; }
      this.prev = v; this.prevT = t; return;
    }
    // ignore gaps over 1 s (paused / backgrounded): restart the grid instead of inventing data
    if (t - this.prevT > 1000) { this.prev = v; this.prevT = t; this.next = t; return; }
    while (this.next <= t) {
      const a = (this.next - this.prevT) / (t - this.prevT);
      const s = this.prev.map((p, i) => p + (v[i] - p) * a) as Sample;
      this.onSample(this.next, s);
      this.next += this.periodMs;
    }
    this.prev = v; this.prevT = t;
  }
  reset() { this.prev = null; this.prevT = -1; this.next = -1; }
}

/** Rolling buffer: every STEP new samples, emits the last WINDOW samples. */
export class WindowBuilder {
  private buf: Sample[] = []; private times: number[] = []; private since = 0;
  constructor(private onWindow: (w: Sample[], startT: number, endT: number) => void,
    private size = WINDOW, private step = STEP) {}
  push(t: number, s: Sample) {
    this.buf.push(s); this.times.push(t); this.since++;
    if (this.buf.length > this.size) { this.buf.shift(); this.times.shift(); }
    if (this.buf.length === this.size && this.since >= this.step) {
      this.since = 0;
      this.onWindow(this.buf.slice(), this.times[0], this.times[this.times.length - 1]);
    }
  }
  reset() { this.buf = []; this.times = []; this.since = 0; }
}

/** Majority vote over the last n labels (plan: n = 5, about 6 s), so the label does not flicker. */
export class MajorityVote {
  private q: string[] = [];
  constructor(private n = 5) {}
  push(label: string) {
    this.q.push(label); if (this.q.length > this.n) this.q.shift();
    const c = new Map<string, number>();
    for (const l of this.q) c.set(l, (c.get(l) ?? 0) + 1);
    let best = label, bc = 0;
    // ties go to the most recent label
    for (let i = this.q.length - 1; i >= 0; i--) { const k = c.get(this.q[i])!; if (k > bc) { bc = k; best = this.q[i]; } }
    return best;
  }
  reset() { this.q = []; }
}

/** Convert a DeviceMotionEvent to a UCI-style sample (g and rad/s). Returns null if the event has no data. */
export function motionToSample(e: { accelerationIncludingGravity: { x: number | null; y: number | null; z: number | null } | null; rotationRate: { alpha: number | null; beta: number | null; gamma: number | null } | null }): Sample | null {
  const a = e.accelerationIncludingGravity; const r = e.rotationRate;
  if (!a || a.x === null) return null;
  const d2r = Math.PI / 180;
  return [
    (a.x ?? 0) / G, (a.y ?? 0) / G, (a.z ?? 0) / G,
    // rotationRate: beta = x axis, gamma = y axis, alpha = z axis (deg/s)
    (r?.beta ?? 0) * d2r, (r?.gamma ?? 0) * d2r, (r?.alpha ?? 0) * d2r,
  ];
}

// ---------------------------------------------------------------- KU-HAR stream (for the in-app model)
// The in-app model was trained on KU-HAR: 100 Hz, 300-sample (3 s) windows, acceleration WITHOUT
// gravity in m/s^2, rotation in rad/s. These helpers build that from the same motion events.
export const KUHAR_RATE_HZ = 100;
export const KUHAR_WINDOW = 300;

/** Acceleration without gravity in m/s^2 from a DeviceMotionEvent, or null if the phone does not report it. */
export function motionToLinear(e: { acceleration?: { x: number | null; y: number | null; z: number | null } | null }): [number, number, number] | null {
  const a = e.acceleration;
  if (!a || a.x === null || a.x === undefined) return null;
  return [a.x, a.y ?? 0, a.z ?? 0];
}

/**
 * Fallback when the phone gives no gravity-free acceleration (and for the simulator): estimate gravity
 * as the slow part of the signal (low-pass filter) and subtract it. Input in g, output in m/s^2.
 */
export class GravityRemover {
  private g: [number, number, number] | null = null; private lastT = 0;
  constructor(private tauMs = 500) {}
  remove(t: number, s: Sample): [number, number, number] {
    if (this.g === null || t <= this.lastT || t - this.lastT > 1000) { this.g = [s[0], s[1], s[2]]; this.lastT = t; return [0, 0, 0]; }
    const a = 1 - Math.exp(-(t - this.lastT) / this.tauMs);
    this.lastT = t;
    for (let i = 0; i < 3; i++) this.g[i] += (s[i] - this.g[i]) * a;
    return [(s[0] - this.g[0]) * G, (s[1] - this.g[1]) * G, (s[2] - this.g[2]) * G];
  }
  reset() { this.g = null; this.lastT = 0; }
}

/**
 * Keeps the label on screen steady:
 *  - a prediction the model is unsure about (confidence below minConf) is ignored, the label stays;
 *  - a different label must come `need` times in a row before the screen switches to it.
 * Labels in `special` (no model / model unreachable) have no confidence and skip the first rule.
 */
export class LabelSmoother {
  private current: string | null = null; private cand: string | null = null; private count = 0;
  constructor(private need = 2, private minConf = 0.5, private special: string[] = []) {}
  push(label: string, confidence: number): string {
    const isSpecial = this.special.includes(label);
    if (this.current === null) { this.current = label; return label; }
    if (!isSpecial && confidence < this.minConf) return this.current;
    if (label === this.current) { this.cand = null; this.count = 0; return this.current; }
    // nothing real on screen yet: show the first real label straight away
    if (this.special.includes(this.current) && !isSpecial) { this.current = label; this.cand = null; this.count = 0; return label; }
    if (label === this.cand) this.count++; else { this.cand = label; this.count = 1; }
    if (this.count >= this.need) { this.current = label; this.cand = null; this.count = 0; }
    return this.current;
  }
  reset() { this.current = null; this.cand = null; this.count = 0; }
}
