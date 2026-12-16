/**
 * In-browser model (Settings -> Activity model -> "In-app model").
 *
 * Runs the KU-HAR 1D-CNN + BiGRU trained in app.ipynb, fully on the phone (no server, works offline).
 *
 * Setup: run the last section of app.ipynb ("Export the model for the phone app"), download
 * `har_model.json` and put it in  trackapp/public/model/har_model.json
 *
 * The model was trained on KU-HAR, which is NOT the app's usual 128 x 6 window. It needs
 * `SensorWindow.kuhar`: 300 rows x 6 at 100 Hz, acceleration WITHOUT gravity in m/s^2 and rotation
 * in rad/s. The tracker builds that for us (see lib/tracker.ts). The maths is in ./kuharNet.ts.
 */
import type { PredictFn } from './predictor';
import { isStill, parseNet, predictProbs, STILL, toAppLabels, type Net } from './kuharNet';

export const CUSTOM_MODEL_NAME = 'KU-HAR CNN + BiGRU';
export const MODEL_URL = `${import.meta.env.BASE_URL}model/har_model.json`;

let netPromise: Promise<Net> | null = null;

/** Download and decode the model once; later calls reuse it. A failed load is retried on the next window. */
export function loadNet(): Promise<Net> {
  netPromise ??= (async () => {
    let json: unknown;
    try {
      const res = await fetch(MODEL_URL);
      if (!res.ok) throw new Error(String(res.status));
      json = await res.json();
    } catch {
      throw new Error('Model file not found. Put har_model.json in public/model/');
    }
    return parseNet(json);
  })().catch((e) => { netPromise = null; throw e; });
  return netPromise;
}

export const customPredict: PredictFn = async (w) => {
  const net = await loadNet();
  if (!w.kuhar || w.kuhar.length < net.window) throw new Error('Collecting the first 3 seconds');
  const win = w.kuhar.slice(-net.window);
  // Phone barely moving: say "still" without asking the model, so hand tremor is not read as an activity.
  if (isStill(win)) return { label: STILL, confidence: 1, probs: { [STILL]: 1 }, model: net.name };
  return { ...toAppLabels(net.classes, predictProbs(net, win)), model: net.name };
};
