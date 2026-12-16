/**
 * Runs the trained KU-HAR model (1D-CNN + BiGRU, trained in app.ipynb) in plain TypeScript.
 * No ML library: the notebook exports the weights to `har_model.json` and this file does the maths.
 *
 * Model input : 300 rows x 6 values at 100 Hz (3 seconds)
 *               [ax, ay, az] = acceleration WITHOUT gravity in m/s^2, [gx, gy, gz] = rotation in rad/s
 * Model output: one probability per KU-HAR activity (18 classes)
 *
 * Arrays are flat Float32Arrays in (time, channel) order: value at time t, channel c is x[t * channels + c].
 */

type F32 = Float32Array;

export type Op =
  | { type: 'conv1d'; k: number; cin: number; cout: number; kernel: F32; bias: F32 }
  | { type: 'bn'; n: number; scale: F32; shift: F32 }
  | { type: 'relu' }
  | { type: 'maxpool'; size: number }
  | { type: 'bigru'; cin: number; units: number; fw: GruWeights; bw: GruWeights }
  | { type: 'gap' }
  | { type: 'dense'; cin: number; cout: number; kernel: F32; bias: F32; activation: string };

export interface GruWeights { kernel: F32; recurrent: F32; bias: F32 }

export interface Net {
  name: string;
  window: number;      // 300
  rate: number;        // 100
  channels: number;    // 6
  classes: string[];
  mean: number[];      // training scaler, one value per channel
  std: number[];
  ops: Op[];
  reference?: { n: number; input: F32; expected: F32 };
}

/** base64 -> Float32Array (the notebook writes little-endian float32). */
export function b64ToF32(s: string, expectedLength?: number): F32 {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const out = new Float32Array(bytes.buffer, 0, bytes.length >> 2);
  if (expectedLength !== undefined && out.length !== expectedLength)
    throw new Error(`Model file is damaged: expected ${expectedLength} numbers, got ${out.length}`);
  return out;
}

/** Turn the JSON written by the notebook into a ready-to-run network. */
export function parseNet(j: any): Net {
  if (!j || j.format !== 'kuhar-json-1') throw new Error('Not a har_model.json file (wrong format)');
  const ops: Op[] = (j.ops as any[]).map((o): Op => {
    switch (o.type) {
      case 'conv1d':
        return { type: 'conv1d', k: o.k, cin: o.cin, cout: o.cout,
          kernel: b64ToF32(o.kernel, o.k * o.cin * o.cout), bias: b64ToF32(o.bias, o.cout) };
      case 'bn': {
        // fold the four BatchNorm arrays into y = x * scale + shift
        const g = b64ToF32(o.gamma, o.n), b = b64ToF32(o.beta, o.n), m = b64ToF32(o.mean, o.n), v = b64ToF32(o.var, o.n);
        const scale = new Float32Array(o.n), shift = new Float32Array(o.n);
        for (let i = 0; i < o.n; i++) { scale[i] = g[i] / Math.sqrt(v[i] + o.eps); shift[i] = b[i] - m[i] * scale[i]; }
        return { type: 'bn', n: o.n, scale, shift };
      }
      case 'relu': return { type: 'relu' };
      case 'maxpool': return { type: 'maxpool', size: o.size };
      case 'bigru': {
        const u = o.units;
        const dir = (d: any): GruWeights => ({
          kernel: b64ToF32(d.kernel, o.cin * 3 * u), recurrent: b64ToF32(d.recurrent, u * 3 * u), bias: b64ToF32(d.bias, 2 * 3 * u),
        });
        return { type: 'bigru', cin: o.cin, units: u, fw: dir(o.fw), bw: dir(o.bw) };
      }
      case 'gap': return { type: 'gap' };
      case 'dense':
        return { type: 'dense', cin: o.cin, cout: o.cout, kernel: b64ToF32(o.kernel, o.cin * o.cout),
          bias: b64ToF32(o.bias, o.cout), activation: o.activation ?? 'softmax' };
      default: throw new Error(`Model file has a layer this app cannot run: ${o.type}`);
    }
  });
  const net: Net = { name: j.name ?? 'kuhar-cnn-bigru', window: j.window, rate: j.rate, channels: j.channels,
    classes: j.classes, mean: j.mean, std: j.std, ops };
  if (j.reference) {
    const n = j.reference.n;
    net.reference = { n, input: b64ToF32(j.reference.input, n * net.window * net.channels),
      expected: b64ToF32(j.reference.expected, n * net.classes.length) };
  }
  return net;
}

// ---------------------------------------------------------------- layers

/** Conv1D, stride 1, padding "same". Kernel layout (k, cin, cout), as Keras stores it. */
export function conv1dSame(x: F32, T: number, cin: number, cout: number, k: number, K: F32, b: F32): F32 {
  const y = new Float32Array(T * cout);
  const pad = (k - 1) >> 1;
  for (let t = 0; t < T; t++) {
    const yo = t * cout;
    for (let o = 0; o < cout; o++) y[yo + o] = b[o];
    for (let i = 0; i < k; i++) {
      const tt = t + i - pad;
      if (tt < 0 || tt >= T) continue;          // outside the window counts as zero
      const xo = tt * cin, ko = i * cin * cout;
      for (let c = 0; c < cin; c++) {
        const xv = x[xo + c];
        if (xv === 0) continue;
        const kb = ko + c * cout;
        for (let o = 0; o < cout; o++) y[yo + o] += xv * K[kb + o];
      }
    }
  }
  return y;
}

/** MaxPooling1D with stride = size. Leftover steps at the end are dropped, as in Keras. */
export function maxPool(x: F32, T: number, C: number, size: number): { y: F32; T: number } {
  const To = Math.floor(T / size);
  const y = new Float32Array(To * C);
  for (let t = 0; t < To; t++)
    for (let c = 0; c < C; c++) {
      let m = -Infinity;
      for (let i = 0; i < size; i++) { const v = x[(t * size + i) * C + c]; if (v > m) m = v; }
      y[t * C + c] = m;
    }
  return { y, T: To };
}

const sigmoid = (v: number) => 1 / (1 + Math.exp(-v));

/**
 * One direction of a Keras GRU (reset_after=True, the Keras default). Gate order in the weights: z, r, h.
 * Writes the hidden state of every time step into out[t * stride + offset ...].
 */
export function gruDirection(x: F32, T: number, cin: number, u: number, w: GruWeights, reverse: boolean,
  out: F32, stride: number, offset: number) {
  const u3 = 3 * u;
  const h = new Float32Array(u), gx = new Float32Array(u3), gh = new Float32Array(u3);
  const { kernel: W, recurrent: U, bias: B } = w;
  for (let s = 0; s < T; s++) {
    const t = reverse ? T - 1 - s : s;
    for (let j = 0; j < u3; j++) { gx[j] = B[j]; gh[j] = B[u3 + j]; }   // input bias, recurrent bias
    const xo = t * cin;
    for (let c = 0; c < cin; c++) {
      const xv = x[xo + c];
      if (xv === 0) continue;
      const base = c * u3;
      for (let j = 0; j < u3; j++) gx[j] += xv * W[base + j];
    }
    for (let c = 0; c < u; c++) {
      const hv = h[c];
      if (hv === 0) continue;
      const base = c * u3;
      for (let j = 0; j < u3; j++) gh[j] += hv * U[base + j];
    }
    const oo = t * stride + offset;
    for (let j = 0; j < u; j++) {
      const z = sigmoid(gx[j] + gh[j]);                         // update gate
      const r = sigmoid(gx[u + j] + gh[u + j]);                 // reset gate
      const n = Math.tanh(gx[2 * u + j] + r * gh[2 * u + j]);   // candidate state
      h[j] = z * h[j] + (1 - z) * n;
      out[oo + j] = h[j];
    }
  }
}

export function softmax(v: F32): F32 {
  let m = -Infinity;
  for (let i = 0; i < v.length; i++) if (v[i] > m) m = v[i];
  const out = new Float32Array(v.length);
  let sum = 0;
  for (let i = 0; i < v.length; i++) { out[i] = Math.exp(v[i] - m); sum += out[i]; }
  for (let i = 0; i < v.length; i++) out[i] /= sum;
  return out;
}

// ---------------------------------------------------------------- whole network

/** Run the network on one already-scaled window (flat, window x channels). Returns class probabilities. */
export function forward(net: Net, input: F32): F32 {
  let x = input, T = net.window, C = net.channels;
  for (const op of net.ops) {
    switch (op.type) {
      case 'conv1d':
        x = conv1dSame(x, T, op.cin, op.cout, op.k, op.kernel, op.bias); C = op.cout; break;
      case 'bn': {
        const y = new Float32Array(x.length);
        for (let i = 0; i < x.length; i++) { const c = i % C; y[i] = x[i] * op.scale[c] + op.shift[c]; }
        x = y; break;
      }
      case 'relu': {
        const y = new Float32Array(x.length);
        for (let i = 0; i < x.length; i++) y[i] = x[i] > 0 ? x[i] : 0;
        x = y; break;
      }
      case 'maxpool': { const r = maxPool(x, T, C, op.size); x = r.y; T = r.T; break; }
      case 'bigru': {
        const y = new Float32Array(T * 2 * op.units);
        gruDirection(x, T, op.cin, op.units, op.fw, false, y, 2 * op.units, 0);
        gruDirection(x, T, op.cin, op.units, op.bw, true, y, 2 * op.units, op.units);
        x = y; C = 2 * op.units; break;
      }
      case 'gap': {
        const y = new Float32Array(C);
        for (let t = 0; t < T; t++) for (let c = 0; c < C; c++) y[c] += x[t * C + c];
        for (let c = 0; c < C; c++) y[c] /= T;
        x = y; T = 1; break;
      }
      case 'dense': {
        const y = new Float32Array(op.cout);
        for (let o = 0; o < op.cout; o++) y[o] = op.bias[o];
        for (let c = 0; c < op.cin; c++) { const xv = x[c], base = c * op.cout; for (let o = 0; o < op.cout; o++) y[o] += xv * op.kernel[base + o]; }
        x = op.activation === 'softmax' ? softmax(y) : y; C = op.cout; break;
      }
    }
  }
  return x;
}

/** Scale a raw window with the training mean and spread (flat, window x channels). */
export function scaleWindow(net: Net, raw: ArrayLike<number>): F32 {
  const C = net.channels, out = new Float32Array(net.window * C);
  for (let i = 0; i < out.length; i++) { const c = i % C; out[i] = (raw[i] - net.mean[c]) / net.std[c]; }
  return out;
}

/** samples: `net.window` rows of [ax, ay, az, gx, gy, gz] (not scaled). Returns class probabilities. */
export function predictProbs(net: Net, samples: number[][]): F32 {
  if (samples.length !== net.window) throw new Error(`Model needs ${net.window} samples, got ${samples.length}`);
  const flat = new Float32Array(net.window * net.channels);
  for (let t = 0; t < net.window; t++) for (let c = 0; c < net.channels; c++) flat[t * net.channels + c] = samples[t][c];
  return forward(net, scaleWindow(net, flat));
}

// ---------------------------------------------------------------- KU-HAR classes -> labels shown in the app

/**
 * KU-HAR class name -> app label. Classes that mean the same thing for the map are merged.
 *
 * Standing, sitting and lying all become "still": KU-HAR has gravity removed, so the sensors cannot
 * tell which way up the body is, and the model mixes these three up (Stand recall was 25 % on the
 * test people). It is reliable at knowing that you are not moving, so that is what the app shows.
 */
export const STILL = 'still';
export const APP_LABEL: Record<string, string> = {
  'Stand': STILL, 'Talk-stand': STILL, 'Sit': STILL, 'Talk-sit': STILL, 'Lay': STILL,
  'Walk': 'walking', 'Walk-backwards': 'walking', 'Walk-circle': 'walking',
  'Run': 'running',
  'Stair-up': 'stairs', 'Stair-down': 'stairs',
};

/** Every label the in-app model can show, in the order used by the "check the model" picker. */
export const MODEL_LABELS = [STILL, 'walking', 'running', 'stairs', 'jump', 'pick', 'push-up', 'sit-up', 'stand-sit', 'lay-stand', 'table-tennis'];

/**
 * How much the phone moved in a window: RMS size of the gravity-free acceleration (m/s^2) and of the
 * rotation (rad/s). Below both limits the phone is treated as not moving and the model is not asked.
 * The limits come from the KU-HAR training data: every Stand, Sit and Lay window is below them and
 * not one window of walking, running, stairs, jumping, picking, push-ups or sit-ups is.
 */
export const STILL_ACC = 0.5;
export const STILL_GYRO = 0.2;
export function motionLevel(samples: number[][]): { acc: number; gyro: number } {
  let a = 0, g = 0;
  for (const s of samples) { a += s[0] * s[0] + s[1] * s[1] + s[2] * s[2]; g += s[3] * s[3] + s[4] * s[4] + s[5] * s[5]; }
  const n = Math.max(1, samples.length);
  return { acc: Math.sqrt(a / n), gyro: Math.sqrt(g / n) };
}
export const isStill = (samples: number[][]) => { const m = motionLevel(samples); return m.acc < STILL_ACC && m.gyro < STILL_GYRO; };

/** Add up the probabilities of classes that share an app label; other classes keep their own (lower-case) name. */
export function toAppLabels(classes: string[], probs: ArrayLike<number>): { label: string; confidence: number; probs: Record<string, number> } {
  const merged: Record<string, number> = {};
  classes.forEach((name, i) => { const l = APP_LABEL[name] ?? name.toLowerCase(); merged[l] = (merged[l] ?? 0) + probs[i]; });
  let label = '', confidence = -1;
  for (const [l, p] of Object.entries(merged)) if (p > confidence) { label = l; confidence = p; }
  return { label, confidence, probs: merged };
}
