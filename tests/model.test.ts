import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { conv1dSame, forward, gruDirection, isStill, maxPool, motionLevel, parseNet, predictProbs, scaleWindow, softmax, toAppLabels } from '../src/model/kuharNet';
import { GravityRemover, LabelSmoother, motionToLinear, Resampler, KUHAR_RATE_HZ, type Sample } from '../src/lib/windowing';
import { checkCsv, score, toRuns, type CheckEntry } from '../src/lib/check';

const f32 = (a: number[]) => Float32Array.from(a);

describe('KU-HAR model layers', () => {
  it('conv1d with "same" padding treats the outside as zero', () => {
    const y = conv1dSame(f32([1, 2, 3]), 3, 1, 1, 3, f32([1, 2, 3]), f32([0.5]));
    expect(Array.from(y)).toEqual([8.5, 14.5, 8.5]);
  });
  it('conv1d handles several input and output channels', () => {
    // T=2, cin=2, cout=2, k=1: a plain matrix multiply per time step. kernel[(c) * cout + o]
    const y = conv1dSame(f32([1, 2, 3, 4]), 2, 2, 2, 1, f32([1, 10, 100, 1000]), f32([0, 0]));
    expect(Array.from(y)).toEqual([201, 2010, 403, 4030]);
  });
  it('max pooling drops the leftover step', () => {
    const r = maxPool(f32([1, 3, 2, 5, 9]), 5, 1, 2);
    expect(r.T).toBe(2); expect(Array.from(r.y)).toEqual([3, 5]);
  });
  it('softmax sums to 1 and keeps the order', () => {
    const p = softmax(f32([1, 3, 2]));
    expect(p[0] + p[1] + p[2]).toBeCloseTo(1); expect(p[1]).toBeGreaterThan(p[2]);
  });
  it('GRU follows the Keras reset_after formula, forward and backward', () => {
    const W = [0.5, -0.3, 0.8], U = [0.1, 0.2, -0.4], B = [0.01, 0.02, 0.03, 0.04, 0.05, 0.06];
    const w = { kernel: f32(W), recurrent: f32(U), bias: f32(B) };
    const sig = (v: number) => 1 / (1 + Math.exp(-v));
    const step = (x: number, h: number) => {
      const z = sig(W[0] * x + B[0] + U[0] * h + B[3]);
      const r = sig(W[1] * x + B[1] + U[1] * h + B[4]);
      const n = Math.tanh(W[2] * x + B[2] + r * (U[2] * h + B[5]));
      return z * h + (1 - z) * n;
    };
    const xs = [1, -2, 0.5];
    const fw = new Float32Array(3), bw = new Float32Array(3);
    gruDirection(f32(xs), 3, 1, 1, w, false, fw, 1, 0);
    gruDirection(f32(xs), 3, 1, 1, w, true, bw, 1, 0);
    let h = 0; const ef = xs.map((x) => (h = step(x, h)));
    h = 0; const eb = [0, 0, 0]; for (let t = 2; t >= 0; t--) eb[t] = h = step(xs[t], h);
    ef.forEach((v, i) => expect(fw[i]).toBeCloseTo(v, 5));
    eb.forEach((v, i) => expect(bw[i]).toBeCloseTo(v, 5));
  });
});

describe('KU-HAR labels and input stream', () => {
  it('merges standing, sitting and lying into one "still" label', () => {
    // no single posture wins (walk has 0.3), but together the still postures do
    const r = toAppLabels(['Stand', 'Sit', 'Lay', 'Walk', 'Jump'], [0.25, 0.2, 0.2, 0.3, 0.05]);
    expect(r.label).toBe('still'); expect(r.confidence).toBeCloseTo(0.65);
    expect(r.probs.walking).toBeCloseTo(0.3); expect(r.probs.jump).toBeCloseTo(0.05);
  });
  it('treats a barely moving phone as still and a walking-sized signal as moving', () => {
    const quiet = Array.from({ length: 300 }, (_, t) => [0.1 * Math.sin(t / 3), 0.05, 0, 0.03, 0, 0.02]);
    const walk = Array.from({ length: 300 }, (_, t) => [3 * Math.sin(t / 8), 2 * Math.cos(t / 8), 1, 0.5, 0.3, 0.2]);
    expect(isStill(quiet)).toBe(true); expect(isStill(walk)).toBe(false);
    expect(motionLevel(walk).acc).toBeGreaterThan(2);
  });
  it('reads gravity-free acceleration when the phone reports it', () => {
    expect(motionToLinear({ acceleration: { x: 1, y: 2, z: 3 } })).toEqual([1, 2, 3]);
    expect(motionToLinear({ acceleration: { x: null, y: null, z: null } })).toBeNull();
    expect(motionToLinear({})).toBeNull();
  });
  it('gravity remover gives about zero for a still phone and passes quick movement through', () => {
    const g = new GravityRemover();
    let last = [9, 9, 9];
    for (let t = 0; t < 5000; t += 16) last = g.remove(t, [0, 1, 0, 0, 0, 0]);
    last.forEach((v) => expect(Math.abs(v)).toBeLessThan(1e-6));
    const bump = g.remove(5010, [0, 1.5, 0, 0, 0, 0]);      // sudden 0.5 g push on y
    expect(bump[1]).toBeGreaterThan(4); expect(bump[1]).toBeLessThan(0.5 * 9.80665 + 1e-6);
  });
  it('resamples ~60 Hz events to 100 Hz for the model', () => {
    let n = 0; const rs = new Resampler(() => { n++; }, 1000 / KUHAR_RATE_HZ);
    for (let t = 0; t <= 3000; t += 16.7) rs.push(t, [0, 0, 0, 0, 0, 0] as Sample);
    expect(n).toBeGreaterThanOrEqual(299); expect(n).toBeLessThanOrEqual(301);
  });
});

// The real check: the exported file contains a few windows together with the answers Keras gave.
// Runs when the model file is in place (or KUHAR_MODEL points to one); skipped otherwise.
const MODEL_FILE = process.env.KUHAR_MODEL ?? 'public/model/har_model.json';
describe.skipIf(!existsSync(MODEL_FILE))('exported model file', () => {
  it('gives the same probabilities as Keras', () => {
    const net = parseNet(JSON.parse(readFileSync(MODEL_FILE, 'utf8')));
    const ref = net.reference!;
    expect(ref.n).toBeGreaterThan(0);
    const size = net.window * net.channels, nc = net.classes.length;
    let worst = 0;
    for (let i = 0; i < ref.n; i++) {
      const probs = forward(net, scaleWindow(net, ref.input.subarray(i * size, (i + 1) * size)));
      for (let c = 0; c < nc; c++) worst = Math.max(worst, Math.abs(probs[c] - ref.expected[i * nc + c]));
    }
    expect(worst).toBeLessThan(1e-3);
  });
  it('predicts from a rows x 6 window and is fast enough for one window every 1.28 s', () => {
    const net = parseNet(JSON.parse(readFileSync(MODEL_FILE, 'utf8')));
    const rows = Array.from({ length: net.window }, (_, t) => [Math.sin(t / 5), 0, 0, 0, 0.1, 0]);
    const t0 = performance.now();
    const probs = predictProbs(net, rows);
    const ms = performance.now() - t0;
    expect(probs.length).toBe(net.classes.length);
    expect(Array.from(probs).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 4);
    expect(ms).toBeLessThan(1000);
  });
});

describe('steady label on screen', () => {
  const special = ['unlabelled', 'unknown'];
  it('shows the first label at once, then needs two in a row to switch', () => {
    const v = new LabelSmoother(2, 0.5, special);
    expect(v.push('still', 1)).toBe('still');
    expect(v.push('walking', 0.9)).toBe('still');      // only once so far
    expect(v.push('still', 1)).toBe('still');          // back to still: the walking candidate is dropped
    expect(v.push('walking', 0.9)).toBe('still');
    expect(v.push('walking', 0.8)).toBe('walking');    // twice in a row
  });
  it('ignores predictions the model is unsure about', () => {
    const v = new LabelSmoother(2, 0.5, special);
    v.push('walking', 0.9);
    expect(v.push('pick', 0.3)).toBe('walking'); expect(v.push('pick', 0.4)).toBe('walking');
  });
  it('replaces "unknown" with the first real label straight away, and shows unknown if the model stays down', () => {
    const v = new LabelSmoother(2, 0.5, special);
    expect(v.push('unknown', 0)).toBe('unknown');
    expect(v.push('running', 0.8)).toBe('running');
    expect(v.push('unknown', 0)).toBe('running'); expect(v.push('unknown', 0)).toBe('unknown');
  });
});

describe('check the model', () => {
  const e = (at: number, shown: string, truth: string | null): CheckEntry => ({ at, shown, raw: shown, confidence: 0.9, truth });
  const log = [e(1000, 'still', 'still'), e(2280, 'still', 'still'), e(3560, 'walking', 'walking'), e(4840, 'stairs', 'walking'), e(6120, 'walking', null)];
  it('joins equal predictions into timed runs', () => {
    const r = toRuns(log);
    expect(r.map((x) => [x.shown, x.n])).toEqual([['still', 2], ['walking', 1], ['stairs', 1], ['walking', 1]]);
    expect(r[0].start).toBe(1000); expect(r[0].end).toBe(2280);
  });
  it('counts how often the app agreed with what you said you were doing', () => {
    const sc = score(log);
    expect(sc.n).toBe(4); expect(sc.ok).toBe(3);                       // the entry with no truth is not counted
    expect(sc.per.find((p) => p.truth === 'walking')).toMatchObject({ n: 2, ok: 1 });
  });
  it('writes one CSV row per prediction', () => {
    const lines = checkCsv(log).split('\n');
    expect(lines.length).toBe(6); expect(lines[4].endsWith(',no')).toBe(true); expect(lines[5].endsWith(',')).toBe(true);
  });
});
