// Small key/value settings, kept in localStorage (the plan: localStorage for settings only).
export type PredictorMode = 'placeholder' | 'http' | 'custom';

export interface Settings {
  gpsIntervalSec: number;      // keep one GPS point every N seconds (1..60)
  maxAccuracyM: number;        // drop fixes worse than this
  predictorMode: PredictorMode;
  endpoint: string;            // used when predictorMode === 'http'
  showRaw: boolean;            // History map: raw instead of smoothed path
  speedRule: boolean;          // GPS speed > 8 m/s for 30 s => "vehicle"
  demo: boolean;               // simulated sensors (desktop / preview)
}

const KEY = 'mt.settings.v1';
const inFrame = (() => { try { return window.self !== window.top; } catch { return true; } })();

export const DEFAULTS: Settings = {
  gpsIntervalSec: 5,
  maxAccuracyM: 30,
  predictorMode: 'custom',
  endpoint: 'https://localhost:8000/predict',
  showRaw: false,
  speedRule: true,
  demo: inFrame,
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS };
  } catch { return { ...DEFAULTS }; }
}

export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ }
}

export function getFlag(key: string): string | null {
  try { return localStorage.getItem('mt.' + key); } catch { return null; }
}
export function setFlag(key: string, value: string | null) {
  try { value === null ? localStorage.removeItem('mt.' + key) : localStorage.setItem('mt.' + key, value); } catch { /* ignore */ }
}
