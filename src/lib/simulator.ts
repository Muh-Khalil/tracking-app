// Simulated sensors for desktop testing and the hosted preview (Settings -> Simulated sensors).
// Walks a loop with short pauses and produces ~60 Hz motion events. Not real data.
import type { Sample } from './windowing';

const CENTER = [51.5073, -0.1657]; // a park loop; change freely
export class Simulator {
  private gpsT: any; private motT: any; private t0 = Date.now(); private dist = 0; private lastT = Date.now();
  constructor(private onFix: (f: { ts: number; lat: number; lon: number; accuracy: number; speed: number | null }) => void,
    private onMotion: (t: number, s: Sample) => void) {}
  private phase(now: number) { const c = ((now - this.t0) / 1000) % 150; return c < 100 ? 'walk' : c < 120 ? 'still' : 'run'; }
  start() {
    this.gpsT = setInterval(() => {
      const now = Date.now(), ph = this.phase(now);
      const v = ph === 'walk' ? 1.4 : ph === 'run' ? 3.2 : 0;
      this.dist += v * (now - this.lastT) / 1000; this.lastT = now;
      const ang = this.dist / 350, r = 0.0025;
      const n = () => (Math.random() - 0.5) * 0.00006;
      this.onFix({ ts: now, lat: CENTER[0] + r * Math.sin(ang) + n(), lon: CENTER[1] + r * 1.6 * Math.cos(ang) * Math.sin(ang * 0.5 + 1) + n(), accuracy: 6 + Math.random() * 8, speed: v + (v ? (Math.random() - 0.5) * 0.3 : 0) });
    }, 1000);
    this.motT = setInterval(() => {
      const now = Date.now(), ph = this.phase(now);
      const amp = ph === 'walk' ? 0.25 : ph === 'run' ? 0.7 : 0.01, f = ph === 'run' ? 2.8 : 1.9;
      for (let k = 5; k >= 0; k--) {
        const t = now - k * 16.7, w = 2 * Math.PI * f * t / 1000, n = () => (Math.random() - 0.5) * 0.02;
        this.onMotion(t, [amp * 0.4 * Math.sin(w) + n(), 1 + amp * Math.sin(w * 2) + n(), amp * 0.3 * Math.cos(w) + n(),
          amp * 1.2 * Math.sin(w) + n(), amp * 0.8 * Math.cos(w) + n(), amp * 0.5 * Math.sin(w * 2) + n()]);
      }
    }, 100);
  }
  stop() { clearInterval(this.gpsT); clearInterval(this.motT); }
}
