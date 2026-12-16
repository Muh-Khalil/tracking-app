/**
 * ============================================================================
 *  ACTIVITY MODEL HOOK  -  plug your trained model in here
 * ============================================================================
 *
 * The app calls `predict(window)` every 1.28 s with the latest 2.56 s of motion
 * data. Nothing else in the app needs to change when you connect a model.
 *
 * Input (`SensorWindow.samples`): 128 rows x 6 columns at 50 Hz, UCI HAR layout
 *     [ax, ay, az, gx, gy, gz]
 *     ax..az = accelerationIncludingGravity in g   (m/s^2 / 9.80665)
 *     gx..gz = rotation rate in rad/s
 * It is NOT normalised: apply your own scaler (e.g. the training scaler.json).
 *
 * Output (`Prediction`): { label, confidence (0..1), probs?, model? }
 *
 * Three ways to connect a model (choose in Settings -> "Activity model"):
 *   1. 'http'    - POST {"window": [[...6] x 128]} to an endpoint such as a FastAPI
 *                  /predict route on your own server. Expected reply:
 *                  {"label": "walking", "confidence": 0.93, "probs": {...}, "model": "har-v1"}
 *   2. 'custom'  - run the model in the browser: implement `customPredict` in
 *                  src/model/customModel.ts (e.g. with ONNX Runtime Web or TF.js).
 *   3. 'placeholder' (default) - no model yet; every window is labelled
 *                  PLACEHOLDER_LABEL so tracking, storage and export still work.
 */
import { customPredict, CUSTOM_MODEL_NAME } from './customModel';

export interface SensorWindow {
  samples: number[][];   // 128 x 6, see above
  startTs: number;       // epoch ms of first sample
  endTs: number;         // epoch ms of last sample
  sampleRate: number;    // 50
  gpsSpeed: number | null; // latest GPS speed in m/s, if known (useful for "vehicle")
  /**
   * The last 3 s in the KU-HAR layout, for the in-app model: 300 rows x 6 at 100 Hz,
   * [ax, ay, az] = acceleration WITHOUT gravity in m/s^2, [gx, gy, gz] = rotation in rad/s.
   * null until 3 s of data have been collected.
   */
  kuhar?: number[][] | null;
}

export interface Prediction {
  label: string;
  confidence: number;
  probs?: Record<string, number>;
  model?: string;
}

export type PredictFn = (w: SensorWindow) => Promise<Prediction>;

/** Label stored while no model is connected. Search for it to find this hook. */
export const PLACEHOLDER_LABEL = 'unlabelled';
/** Label stored when the model could not be reached (plan: keep tracking, mark as unknown). */
export const UNKNOWN_LABEL = 'unknown';

/** Activity classes the UI knows colours and icons for. Other labels still work (grey). */
export const KNOWN_LABELS = ['walking', 'running', 'sitting', 'standing', 'stairs', 'vehicle'] as const;

export const placeholderPredict: PredictFn = async () => ({
  label: PLACEHOLDER_LABEL, confidence: 0, model: 'placeholder',
});

export function httpPredictor(endpoint: string, timeoutMs = 4000): PredictFn {
  return async (w) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ window: w.samples }),
        signal: ctl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      return { label: String(j.label), confidence: Number(j.confidence ?? 0), probs: j.probs, model: j.model };
    } finally { clearTimeout(timer); }
  };
}

export function makePredictor(mode: 'placeholder' | 'http' | 'custom', endpoint: string): { fn: PredictFn; name: string } {
  if (mode === 'http') return { fn: httpPredictor(endpoint), name: endpoint };
  if (mode === 'custom') return { fn: customPredict, name: CUSTOM_MODEL_NAME };
  return { fn: placeholderPredict, name: 'Model not connected' };
}
