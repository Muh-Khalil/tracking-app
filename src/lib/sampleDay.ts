// "Add sample day" (demo mode only): writes one clearly-marked synthetic day so History can be tried
// without going outside. Sessions are flagged demo: true.
import { addActivity, addPoint, putSession } from './db';
import { Kalman2D } from './geo';

export async function addSampleDay() {
  const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(8, 0, 0, 0); // yesterday, so it never mixes with real tracking
  let t = d.getTime();
  const sid = `demo${t.toString(36)}`;
  await putSession({ id: sid, start: t, demo: true });
  let lat = 51.5155, lon = -0.1419; const k = new Kalman2D();
  // [label, minutes, speed m/s, heading deg]
  const plan: [string, number, number, number][] = [
    ['sitting', 6, 0, 0], ['walking', 12, 1.4, 120], ['standing', 4, 0, 0], ['vehicle', 14, 9, 200],
    ['walking', 8, 1.3, 260], ['sitting', 10, 0, 0], ['running', 9, 3.1, 30], ['walking', 7, 1.3, 330],
  ];
  for (const [label, min, v, hdg] of plan) {
    const start = t;
    for (let s = 0; s < min * 60; s += 5) {
      const h = (hdg + Math.sin(s / 60) * 25) * Math.PI / 180;
      lat += (v * 5 * Math.cos(h)) / 111_320; lon += (v * 5 * Math.sin(h)) / (111_320 * Math.cos(lat * Math.PI / 180));
      const acc = 5 + Math.random() * 10, nl = lat + (Math.random() - 0.5) * acc / 111_320, no = lon + (Math.random() - 0.5) * acc / 70_000;
      const [slat, slon] = k.update(nl, no, acc, t);
      await addPoint({ sessionId: sid, ts: t, lat: nl, lon: no, accuracy: acc, speed: v, slat, slon });
      t += 5000;
    }
    await addActivity({ sessionId: sid, start, end: t, label, conf: 0.8 + Math.random() * 0.15, n: Math.round(min * 60 / 1.28) });
  }
  await putSession({ id: sid, start: d.getTime(), end: t, demo: true });
}
