import { useEffect, useMemo, useState } from 'react';
import MapView, { type Line, type Marker } from '../components/MapView';
import { Card, actColor, actName } from '../components/ui';
import * as store from '../lib/db';
import { detectStopsTrips, haversine } from '../lib/geo';
import { fmtDist, fmtDur, fmtTime } from '../lib/exporter';
import { loadSettings } from '../lib/settings';
import { PLACEHOLDER_LABEL } from '../model/predictor';

export default function History() {
  const [days, setDays] = useState<string[]>([]);
  const [day, setDay] = useState(store.localDay(Date.now()));
  const [pts, setPts] = useState<store.GpsPoint[]>([]);
  const [acts, setActs] = useState<store.ActivitySegment[]>([]);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const raw = loadSettings().showRaw;

  useEffect(() => { store.daysWithData().then((d) => { setDays(d); if (d.length && !d.includes(day)) setDay(d[0]); }); }, []);
  useEffect(() => {
    setLoading(true);
    const [a, b] = store.dayRange(day);
    Promise.all([store.pointsBetween(a, b), store.activitiesBetween(a, b), store.sessionsBetween(a, b)]).then(([p, ac, ss]) => {
      setPts(p); setActs(ac.sort((x, y) => x.start - y.start)); setDemo(ss.some((s) => s.demo)); setLoading(false);
    });
  }, [day]);

  const view = useMemo(() => {
    const P = pts.map((p) => ({ ts: p.ts, lat: raw ? p.lat : p.slat, lon: raw ? p.lon : p.slon }));
    const labelAt = (t: number) => acts.find((a) => t >= a.start && t <= a.end)?.label ?? PLACEHOLDER_LABEL;
    // split the route into runs of the same activity (and at gaps over 2 min)
    const lines: Line[] = [];
    let cur: Line | null = null, curL = '', prevT = 0;
    for (const p of P) {
      const l = labelAt(p.ts);
      if (!cur || l !== curL || p.ts - prevT > 120_000) {
        const joint: [number, number][] = cur && p.ts - prevT <= 120_000 ? [cur.pts[cur.pts.length - 1]] : [];
        cur = { pts: [...joint, [p.lat, p.lon]], color: actColor(l) }; curL = l; lines.push(cur);
      } else cur.pts.push([p.lat, p.lon]);
      prevT = p.ts;
    }
    const { stops, trips } = detectStopsTrips(P);
    let dist = 0;
    for (let i = 1; i < P.length; i++) if (P[i].ts - P[i - 1].ts < 120_000) dist += haversine(P[i - 1].lat, P[i - 1].lon, P[i].lat, P[i].lon);
    const markers: Marker[] = stops.map((s, i) => ({ at: [s.lat, s.lon], color: '#C9A14A', radius: 7, label: `Stop ${i + 1}: ${fmtTime(s.start)}–${fmtTime(s.end)}` }));
    if (P.length) markers.push({ at: [P[0].lat, P[0].lon], color: '#1B6A6B', radius: 6, label: 'Start' }, { at: [P[P.length - 1].lat, P[P.length - 1].lon], color: '#E4572E', radius: 6, label: 'End' });
    // time per activity, and the main activity of a trip
    const totals = new Map<string, number>();
    for (const a of acts) totals.set(a.label, (totals.get(a.label) ?? 0) + (a.end - a.start));
    const mainAct = (s: number, e: number) => {
      const m = new Map<string, number>();
      for (const a of acts) { const o = Math.min(e, a.end) - Math.max(s, a.start); if (o > 0) m.set(a.label, (m.get(a.label) ?? 0) + o); }
      return [...m.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? PLACEHOLDER_LABEL;
    };
    const span = P.length ? [P[0].ts, P[P.length - 1].ts] : null;
    return { lines, markers, stops, trips, dist, totals, mainAct, span };
  }, [pts, acts, raw]);

  const t0 = acts.length ? Math.min(acts[0].start, view.span?.[0] ?? Infinity) : view.span?.[0] ?? 0;
  const t1 = acts.length ? Math.max(...acts.map((a) => a.end), view.span?.[1] ?? 0) : view.span?.[1] ?? 0;
  const empty = !loading && pts.length === 0 && acts.length === 0;
  const list = days.includes(day) ? days : [day, ...days];

  return (
    <div className="screen history">
      <header className="top">
        <div><h1>History</h1><p className="sub">Routes, stops and trips</p></div>
        <label className="sel">
          <span className="sr">Day</span>
          <select value={day} onChange={(e) => setDay(e.target.value)}>
            {list.map((d) => <option key={d} value={d}>{new Date(store.dayRange(d)[0]).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</option>)}
          </select>
        </label>
      </header>
      {demo && <p className="pill warn inline">Includes sample or simulated data</p>}

      <MapView className="map-hist" lines={view.lines} markers={view.markers} fit empty={empty ? 'No route recorded on this day' : undefined} />

      <div className="stats three">
        <div className="stat"><small>Distance</small><b>{fmtDist(view.dist)}</b></div>
        <div className="stat"><small>Tracked</small><b>{view.span ? fmtDur(view.span[1] - view.span[0]) : '—'}</b></div>
        <div className="stat"><small>Stops</small><b>{view.stops.length}</b></div>
      </div>

      <Card title="Activity timeline">
        {acts.length === 0 ? <p className="muted">No activity labels for this day.</p> : <>
          <div className="timeline" role="img" aria-label="Activity timeline">
            {acts.map((a) => <i key={a.id} title={`${actName(a.label)} ${fmtTime(a.start)}–${fmtTime(a.end)}`}
              style={{ left: `${((a.start - t0) / Math.max(1, t1 - t0)) * 100}%`, width: `${Math.max(0.4, ((a.end - a.start) / Math.max(1, t1 - t0)) * 100)}%`, background: actColor(a.label) }} />)}
          </div>
          <div className="tl-axis"><span>{fmtTime(t0)}</span><span>{fmtTime(t1)}</span></div>
          <ul className="legend">
            {[...view.totals.entries()].sort((a, b) => b[1] - a[1]).map(([l, ms]) => (
              <li key={l}><i style={{ background: actColor(l) }} />{actName(l)}<span>{fmtDur(ms)}</span></li>
            ))}
          </ul>
        </>}
      </Card>

      <Card title="Stops and trips" aside={<small className="muted">stop = 50 m for 3+ min</small>}>
        {view.trips.length === 0 && view.stops.length === 0 ? <p className="muted">Nothing detected yet.</p> : (
          <ol className="tt">
            {mergeTT(view.stops, view.trips).map((e, i) => e.kind === 'stop' ? (
              <li key={i} className="tt-stop"><span className="tt-dot" /><div><b>Stop</b><small>{fmtTime(e.start)}–{fmtTime(e.end)} · {fmtDur(e.end - e.start)}</small></div></li>
            ) : (
              <li key={i} className="tt-trip"><span className="tt-dot" style={{ background: actColor(view.mainAct(e.start, e.end)) }} />
                <div><b>Trip · {actName(view.mainAct(e.start, e.end))}</b><small>{fmtTime(e.start)}–{fmtTime(e.end)} · {fmtDur(e.end - e.start)} · {fmtDist(e.distanceM!)}</small></div></li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}

type TT = { kind: 'stop' | 'trip'; start: number; end: number; distanceM?: number };
function mergeTT(stops: { start: number; end: number }[], trips: { start: number; end: number; distanceM: number }[]): TT[] {
  return [...stops.map((s) => ({ kind: 'stop' as const, ...s })), ...trips.map((t) => ({ kind: 'trip' as const, ...t }))].sort((a, b) => a.start - b.start);
}
