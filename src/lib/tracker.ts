// The tracking engine: GPS + motion -> cleaning, smoothing, windows -> model hook -> IndexedDB.
// React subscribes with useTracker(); all sensor work lives here, outside the UI.
import { useSyncExternalStore } from 'react';
import { acceptFix, haversine, Kalman2D } from './geo';
import { GravityRemover, KUHAR_RATE_HZ, KUHAR_WINDOW, LabelSmoother, motionToLinear, motionToSample, Resampler, WindowBuilder, RATE_HZ, type Sample } from './windowing';
import * as store from './db';
import { loadSettings, setFlag, getFlag, type Settings } from './settings';
import { makePredictor, PLACEHOLDER_LABEL, UNKNOWN_LABEL, type PredictFn } from '../model/predictor';
import { Simulator } from './simulator';
import type { CheckEntry } from './check';

export type Status = 'idle' | 'tracking' | 'paused';
export interface Fix { ts: number; lat: number; lon: number; accuracy: number; speed: number | null; slat: number; slon: number }

const LOG_MAX = 5000;    // about 1 h 45 min of predictions kept in memory

export interface TrackerState {
  status: Status;
  sessionId: string | null;
  sessionStart: number | null;
  fix: Fix | null;
  path: [number, number][];       // today's kept points (smoothed)
  rawPath: [number, number][];
  pointsSaved: number;
  /** label = what is shown (smoothed); raw = this window's own prediction; top = model's best guesses. */
  activity: { label: string; confidence: number; at: number; raw: string; top: [string, number][] } | null;
  truth: string | null;           // "I am really doing ..." picked on the Track screen
  log: CheckEntry[];              // predictions of this session, oldest first
  modelName: string;
  modelError: string | null;
  windows: number;
  motionHz: number;               // measured raw event rate
  lastSample: Sample | null;
  gpsError: string | null;
  motionError: string | null;
  wakeLock: boolean;
  demo: boolean;
  recordLabel: string | null;     // Recording mode label (raw 50 Hz data saved for training)
  recordedSamples: number;
}

const initial: TrackerState = {
  status: 'idle', sessionId: null, sessionStart: null, fix: null, path: [], rawPath: [], pointsSaved: 0,
  activity: null, truth: null, log: [], modelName: '', modelError: null, windows: 0, motionHz: 0, lastSample: null,
  gpsError: null, motionError: null, wakeLock: false, demo: false, recordLabel: null, recordedSamples: 0,
};

class Tracker {
  state: TrackerState = { ...initial };
  private subs = new Set<() => void>();
  private settings: Settings = loadSettings();
  private watchId: number | null = null;
  private kalman = new Kalman2D();
  private lastKept: { lat: number; lon: number; ts: number } | null = null;
  private lastAccepted: { lat: number; lon: number; ts: number } | null = null;
  private resampler = new Resampler((t, s) => this.onSample(t, s));
  private windowsB = new WindowBuilder((w, a, b) => this.onWindow(w, a, b));
  private vote = new LabelSmoother(2, 0.5, [PLACEHOLDER_LABEL, UNKNOWN_LABEL]);
  // Second stream for the in-app KU-HAR model: gravity-free acceleration (m/s^2) + rotation, 100 Hz, last 3 s.
  private kuResampler = new Resampler((_, s) => this.onKuharSample(s), 1000 / KUHAR_RATE_HZ);
  private kuBuf: Sample[] = [];
  private gravity = new GravityRemover();
  private predictor: PredictFn = makePredictor('placeholder', '').fn;
  private inflight = 0;
  private seg: store.ActivitySegment | null = null;
  private fastSince: number | null = null;
  private wake: any = null;
  private evCount = 0; private rateTimer: any = null;
  private recBuf: number[][] = [];
  private sim: Simulator | null = null;
  private perfToEpoch = Date.now() - performance.now();
  private uiTick = 0;

  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  get = () => this.state;
  private set(p: Partial<TrackerState>) { this.state = { ...this.state, ...p }; this.subs.forEach((f) => f()); }

  applySettings(s: Settings) {
    this.settings = s;
    const p = makePredictor(s.predictorMode, s.endpoint);
    this.predictor = p.fn; this.vote.reset();
    this.set({ modelName: p.name, modelError: null });
  }

  /** Must be called from a tap (iOS motion permission + wake lock need a user gesture). */
  async start() {
    if (this.state.status === 'tracking') return;
    this.applySettings(loadSettings());
    const demo = this.settings.demo;
    let sessionId = this.state.sessionId, sessionStart = this.state.sessionStart;
    if (this.state.status === 'idle') {
      sessionId = `s${Date.now().toString(36)}`; sessionStart = Date.now();
      await store.putSession({ id: sessionId, start: sessionStart, demo });
      setFlag('lastSession', sessionId);
      this.kalman = new Kalman2D(); this.lastKept = null; this.lastAccepted = null; this.seg = null;
      await this.loadToday();
      this.set({ log: [], truth: null, activity: null });
    }
    this.set({ status: 'tracking', sessionId, sessionStart, demo, gpsError: null, motionError: null });
    try { await (navigator as any).storage?.persist?.(); } catch { /* optional */ }
    this.acquireWake();
    document.addEventListener('visibilitychange', this.onVisible);
    this.resampler.reset(); this.windowsB.reset();
    this.kuResampler.reset(); this.kuBuf = []; this.gravity.reset();
    this.rateTimer = setInterval(() => { this.set({ motionHz: this.evCount }); this.evCount = 0; }, 1000);

    if (demo) {
      this.sim = new Simulator((f) => this.onFix(f), (t, s) => this.onMotionRaw(t, s));
      this.sim.start();
      return;
    }
    // Motion: iOS 13+ needs an explicit permission prompt from the tap.
    try {
      const DME: any = (window as any).DeviceMotionEvent;
      if (!DME) this.set({ motionError: 'This browser has no motion sensors.' });
      else {
        if (typeof DME.requestPermission === 'function') {
          const r = await DME.requestPermission();
          if (r !== 'granted') this.set({ motionError: 'Motion permission was not granted.' });
        }
        window.addEventListener('devicemotion', this.onMotion);
      }
    } catch (e: any) { this.set({ motionError: e?.message ?? 'Motion sensors unavailable.' }); }
    if (!('geolocation' in navigator)) { this.set({ gpsError: 'This browser has no GPS access.' }); return; }
    this.watchId = navigator.geolocation.watchPosition(
      (p) => this.onFix({ ts: p.timestamp || Date.now(), lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, speed: p.coords.speed }),
      (err) => this.set({ gpsError: err.code === 1 ? 'Location permission denied. Allow location for this site in the browser settings.'
        : err.code === 3 ? 'Still waiting for a GPS fix. Move near a window or outdoors.' : err.message || 'GPS unavailable.' }),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  }

  async pause() {
    if (this.state.status !== 'tracking') return;
    this.stopSensors();
    await this.flushRecording();
    this.set({ status: 'paused', motionHz: 0 });
  }

  async stop() {
    if (this.state.status === 'idle') return;
    this.stopSensors();
    await this.flushRecording();
    if (this.state.sessionId) await store.putSession({ id: this.state.sessionId, start: this.state.sessionStart!, end: Date.now(), demo: this.state.demo });
    this.seg = null; this.vote.reset();
    this.set({ status: 'idle', sessionId: null, sessionStart: null, motionHz: 0, recordLabel: null, truth: null });
  }

  /** Tell the app what you are really doing, so each prediction can be marked right or wrong. null = stop checking. */
  setTruth(label: string | null) { this.set({ truth: label }); }
  clearLog() { this.set({ log: [] }); }

  setRecordLabel(label: string | null) {
    if (label === null) this.flushRecording();
    this.set({ recordLabel: label, recordedSamples: label ? 0 : this.state.recordedSamples });
  }

  async loadToday() {
    const [a, b] = store.dayRange(store.localDay(Date.now()));
    const pts = await store.pointsBetween(a, b);
    this.set({ path: pts.map((p) => [p.slat, p.slon]), rawPath: pts.map((p) => [p.lat, p.lon]), pointsSaved: pts.length });
  }

  private stopSensors() {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    window.removeEventListener('devicemotion', this.onMotion);
    this.sim?.stop(); this.sim = null;
    clearInterval(this.rateTimer);
    document.removeEventListener('visibilitychange', this.onVisible);
    try { this.wake?.release(); } catch { /* ignore */ }
    this.wake = null; this.set({ wakeLock: false });
  }

  private onVisible = () => { if (document.visibilityState === 'visible' && this.state.status === 'tracking') this.acquireWake(); };
  private async acquireWake() {
    try {
      this.wake = await (navigator as any).wakeLock?.request('screen');
      if (this.wake) { this.set({ wakeLock: true }); this.wake.addEventListener?.('release', () => this.set({ wakeLock: false })); }
    } catch { this.set({ wakeLock: false }); }
  }

  // ---------- GPS ----------
  private async onFix(f: { ts: number; lat: number; lon: number; accuracy: number; speed: number | null }) {
    if (this.state.status !== 'tracking') return;
    if (this.state.gpsError) this.set({ gpsError: null }); // a fix arrived: earlier timeouts no longer matter
    const reject = acceptFix(this.lastAccepted, f, this.settings.maxAccuracyM);
    let speed = f.speed;
    if (speed === null && this.lastAccepted && f.ts > this.lastAccepted.ts)
      speed = haversine(this.lastAccepted.lat, this.lastAccepted.lon, f.lat, f.lon) / ((f.ts - this.lastAccepted.ts) / 1000);
    if (reject) { this.set({ fix: { ...f, speed, slat: f.lat, slon: f.lon } }); return; }
    this.lastAccepted = { lat: f.lat, lon: f.lon, ts: f.ts };
    const [slat, slon] = this.kalman.update(f.lat, f.lon, f.accuracy, f.ts);
    const fix: Fix = { ...f, speed, slat, slon };
    // GPS speed rule bookkeeping
    if (speed !== null && speed > 8) this.fastSince ??= f.ts; else this.fastSince = null;

    const due = !this.lastKept || f.ts - this.lastKept.ts >= this.settings.gpsIntervalSec * 1000 - 250;
    if (due && this.state.sessionId) {
      this.lastKept = { lat: f.lat, lon: f.lon, ts: f.ts };
      await store.addPoint({ sessionId: this.state.sessionId, ts: f.ts, lat: f.lat, lon: f.lon, accuracy: f.accuracy, speed, slat, slon });
      this.set({ fix, path: [...this.state.path, [slat, slon]], rawPath: [...this.state.rawPath, [f.lat, f.lon]], pointsSaved: this.state.pointsSaved + 1 });
    } else this.set({ fix });
  }

  // ---------- Motion ----------
  private onMotion = (e: DeviceMotionEvent) => {
    const s = motionToSample(e as any);
    if (!s) return;
    this.onMotionRaw(e.timeStamp + this.perfToEpoch, s, motionToLinear(e as any));
  };
  /** s: UCI-style sample (g, rad/s). lin: gravity-free acceleration in m/s^2 if the phone reports it. */
  private onMotionRaw(t: number, s: Sample, lin: [number, number, number] | null = null) {
    if (this.state.status !== 'tracking') return;
    if (this.state.motionError) this.set({ motionError: null }); // data is flowing after all
    this.evCount++;
    this.resampler.push(t, s);
    const l = lin ?? this.gravity.remove(t, s);
    this.kuResampler.push(t, [l[0], l[1], l[2], s[3], s[4], s[5]]);
  }
  private onKuharSample(s: Sample) {
    this.kuBuf.push(s);
    if (this.kuBuf.length > KUHAR_WINDOW) this.kuBuf.shift();
  }
  private onSample(t: number, s: Sample) {
    this.windowsB.push(t, s);
    if (this.state.recordLabel) {
      this.recBuf.push([Math.round(t), ...s.map((v) => +v.toFixed(5))]);
      if (this.recBuf.length >= RATE_HZ * 10) this.flushRecording();
    }
    if (++this.uiTick % 10 === 0) this.set({ lastSample: s }); // ~5 UI updates/s
  }
  private async flushRecording() {
    if (!this.recBuf.length || !this.state.sessionId) { this.recBuf = []; return; }
    const samples = this.recBuf; this.recBuf = [];
    await store.addRecording({ sessionId: this.state.sessionId, ts: samples[0][0], label: this.state.recordLabel ?? 'unlabelled', samples });
    this.set({ recordedSamples: this.state.recordedSamples + samples.length });
  }

  // ---------- Windows -> model hook ----------
  private async onWindow(w: Sample[], startTs: number, endTs: number) {
    this.set({ windows: this.state.windows + 1 });
    if (this.inflight >= 2) return; // model is slower than 1.28 s: drop this window
    const kuhar = this.kuBuf.length >= KUHAR_WINDOW ? this.kuBuf.slice(-KUHAR_WINDOW) : null;
    if (this.settings.predictorMode === 'custom' && !kuhar) return; // in-app model needs its first 3 s
    this.inflight++;
    let label = UNKNOWN_LABEL, confidence = 0;
    let probs: Record<string, number> | undefined;
    try {
      const p = await this.predictor({ samples: w, startTs, endTs, sampleRate: RATE_HZ, gpsSpeed: this.state.fix?.speed ?? null, kuhar });
      label = p.label; confidence = p.confidence; probs = p.probs;
      if (this.state.modelError) this.set({ modelError: null });
    } catch (e: any) {
      this.set({ modelError: e?.name === 'AbortError' ? 'Model timed out' : (e?.message ?? 'Model unreachable') });
    } finally { this.inflight--; }
    if (this.state.status === 'idle' || !this.state.sessionId) return;
    if (this.settings.speedRule && label !== PLACEHOLDER_LABEL && this.fastSince !== null && endTs - this.fastSince >= 30_000) {
      label = 'vehicle'; confidence = 1; probs = { vehicle: 1 };   // GPS says so, whatever the motion looks like
    }
    const shown = this.vote.push(label, confidence);
    // confidence shown next to the label on screen must be the confidence of THAT label
    const shownConf = shown === label ? confidence : (probs?.[shown] ?? 0);
    const top = probs ? Object.entries(probs).sort((a, b) => b[1] - a[1]).slice(0, 3) : [];
    const real = label !== PLACEHOLDER_LABEL && label !== UNKNOWN_LABEL;
    const log = real ? [...this.state.log.slice(-(LOG_MAX - 1)), { at: endTs, shown, raw: label, confidence, truth: this.state.truth }] : this.state.log;
    this.set({ activity: { label: shown, confidence: shownConf, at: endTs, raw: label, top }, log });
    await this.saveActivity(shown, shownConf, startTs, endTs);
  }

  private async saveActivity(label: string, conf: number, start: number, end: number) {
    const sid = this.state.sessionId!;
    const s = this.seg;
    if (s && s.label === label && s.sessionId === sid && start <= s.end + 3000) {
      s.conf = (s.conf * s.n + conf) / (s.n + 1); s.n++; s.end = end;
      await store.putActivity(s);
    } else {
      // new windows overlap the previous one by 50 %: start the new segment where the old one ended
      const seg: store.ActivitySegment = { sessionId: sid, start: s && s.sessionId === sid ? Math.max(start, s.end) : start, end, label, conf, n: 1 };
      seg.id = await store.addActivity(seg) as number;
      this.seg = seg;
    }
  }
}

export const tracker = new Tracker();
export function useTracker() { return useSyncExternalStore(tracker.subscribe, tracker.get); }
export function consentGiven() { return getFlag('consent') !== null; }
