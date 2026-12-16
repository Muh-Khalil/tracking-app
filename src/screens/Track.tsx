import { useEffect, useMemo, useState } from 'react';
import MapView, { type Line, type Marker } from '../components/MapView';
import { Card, Icon, actColor, actName } from '../components/ui';
import { tracker, useTracker } from '../lib/tracker';
import { download, fmtDur } from '../lib/exporter';
import { checkCsv, fmtClock, score, toRuns } from '../lib/check';
import { PLACEHOLDER_LABEL } from '../model/predictor';
import { MODEL_LABELS } from '../model/kuharNet';

export default function Track({ go }: { go: (t: string) => void }) {
  const s = useTracker();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { if (s.status === 'idle') tracker.loadToday(); }, []);

  const lines: Line[] = useMemo(() => [{ pts: s.path, color: '#1B6A6B' }], [s.path]);
  const markers: Marker[] = useMemo(() => s.fix ? [{ at: [s.fix.slat, s.fix.slon], color: '#1B6A6B', accuracy: s.fix.accuracy, label: 'You are here' }] : [], [s.fix]);
  const follow = s.fix ? [s.fix.slat, s.fix.slon] as [number, number] : null;

  const tracking = s.status === 'tracking', paused = s.status === 'paused';
  const act = s.activity;
  const placeholder = !act || act.label === PLACEHOLDER_LABEL;
  const pct = (v: number) => `${Math.round(v * 100)}%`;

  // "Check the model": newest runs first, and how often the app agreed with what you said you were doing
  const runs = useMemo(() => toRuns(s.log.slice(-600)).reverse().slice(0, 8), [s.log]);
  const sc = useMemo(() => score(s.log), [s.log]);

  return (
    <div className="screen track">
      <header className="top">
        <div><h1>Track</h1><p className="sub">{new Date(now).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</p></div>
        {s.demo && s.status !== 'idle' && <span className="pill warn">Simulated sensors</span>}
      </header>

      {tracking && <div className="banner on" role="status"><span className="dot" />Tracking ON<span className="b-r">{s.sessionStart ? fmtDur(now - s.sessionStart) : ''}</span></div>}
      {paused && <div className="banner paused" role="status">Tracking paused<span className="b-r">No data is being collected</span></div>}
      {s.status === 'idle' && <div className="banner off">Tracking is off</div>}

      <MapView className="map-track" lines={lines} markers={markers} follow={follow}
        empty={s.status === 'idle' ? 'Tap Start to see your position' : 'Waiting for the first GPS fix…'} />

      <div className="controls">
        {s.status === 'idle' && <button className="btn primary big" onClick={() => tracker.start()}><Icon name="play" />Start tracking</button>}
        {tracking && <><button className="btn soft big" onClick={() => tracker.pause()}><Icon name="pause" />Pause</button><button className="btn danger big" onClick={() => tracker.stop()}><Icon name="stop" />Stop</button></>}
        {paused && <><button className="btn primary big" onClick={() => tracker.start()}><Icon name="play" />Resume</button><button className="btn danger big" onClick={() => tracker.stop()}><Icon name="stop" />Stop</button></>}
      </div>

      {(s.gpsError || s.motionError) && (
        <Card className="alert">
          {s.gpsError && <p><b>GPS:</b> {s.gpsError}</p>}
          {s.motionError && <p><b>Motion:</b> {s.motionError}</p>}
          <p className="small">Sensors need HTTPS (or localhost). On a computer, turn on Simulated sensors in <button className="link" onClick={() => go('settings')}>Settings</button>.</p>
        </Card>
      )}

      <Card className="activity">
        <div className="act-badge" style={{ background: actColor(act?.label ?? PLACEHOLDER_LABEL) }} aria-hidden="true"><Icon name="pulse" size={26} /></div>
        <div className="act-main">
          <small>Current activity</small>
          <strong>{act ? actName(act.label) : tracking ? 'Collecting first window…' : '—'}</strong>
          <span className="act-meta">
            {placeholder ? <>Add your model in <button className="link" onClick={() => go('settings')}>Settings</button></> : `${Math.round((act?.confidence ?? 0) * 100)}% confidence · ${s.modelName}`}
          </span>
          {act && act.top.length > 1 && <span className="act-top">Model sees: {act.top.map(([l, p]) => `${actName(l).toLowerCase()} ${pct(p)}`).join(' · ')}</span>}
          {s.modelError && <span className="act-err">Model: {s.modelError}. Tracking continues; windows are marked unknown.</span>}
        </div>
      </Card>

      {(s.status !== 'idle' || s.log.length > 0) && !placeholder && (
        <Card title="Check the model" aside={sc.n > 0 ? <span className={`pill ${sc.ok / sc.n < 0.7 ? 'warn' : ''}`}>{pct(sc.ok / sc.n)} right</span> : undefined}>
          <p className="small first">Pick what you are really doing. Every prediction is then marked right or wrong, with its time.</p>
          <label className="sel chk-pick">
            <span>I am really doing</span>
            <select value={s.truth ?? ''} disabled={!tracking} onChange={(e) => tracker.setTruth(e.target.value || null)}>
              <option value="">Not checking</option>
              {MODEL_LABELS.map((l) => <option key={l} value={l}>{actName(l)}</option>)}
            </select>
          </label>

          {sc.n > 0 && (
            <ul className="chk-score">
              {sc.per.map((p) => (
                <li key={p.truth}><i style={{ background: actColor(p.truth) }} />{actName(p.truth)}
                  <span>{p.ok} of {p.n} right ({pct(p.ok / p.n)}){p.ok / p.n < 0.5 && p.mostShown !== p.truth ? ` · mostly shown as ${actName(p.mostShown).toLowerCase()}` : ''}</span></li>
              ))}
            </ul>
          )}

          {runs.length === 0 ? <p className="muted chk-empty">No predictions yet.</p> : (
            <ol className="chk-log" aria-label="Recent predictions, newest first">
              {runs.map((r) => (
                <li key={r.start}>
                  <code>{fmtClock(r.start)}{r.end > r.start ? `–${fmtClock(r.end)}` : ''}</code>
                  <i style={{ background: actColor(r.shown) }} /><b>{actName(r.shown)}</b>
                  {r.truth !== null && <span className={r.shown === r.truth ? 'ok' : 'bad'}>{r.shown === r.truth ? 'right' : `wrong, you: ${actName(r.truth).toLowerCase()}`}</span>}
                </li>
              ))}
            </ol>
          )}
          <div className="grid2 chk-btns">
            <button className="btn soft" disabled={!s.log.length} onClick={() => download(`trackapp-check-${Date.now()}.csv`, checkCsv(s.log), 'text/csv')}><Icon name="download" size={18} />Save as CSV</button>
            <button className="btn ghost" disabled={!s.log.length} onClick={() => tracker.clearLog()}>Clear list</button>
          </div>
        </Card>
      )}

      <div className="stats">
        <Stat k="GPS accuracy" v={s.fix ? `±${Math.round(s.fix.accuracy)} m` : '—'} warn={!!s.fix && s.fix.accuracy > 30} />
        <Stat k="Speed" v={s.fix?.speed != null ? `${(s.fix.speed * 3.6).toFixed(1)} km/h` : '—'} />
        <Stat k="Points today" v={String(s.pointsSaved)} />
        <Stat k="Motion rate" v={tracking ? `${s.motionHz} Hz` : '—'} />
      </div>

      {tracking && s.lastSample && (
        <Card title="Live sensors" aside={<span className="pill">{s.windows} windows</span>}>
          <div className="axes">
            {['ax', 'ay', 'az'].map((k, i) => <Axis key={k} k={k} v={s.lastSample![i]} unit="g" max={2} />)}
            {['gx', 'gy', 'gz'].map((k, i) => <Axis key={k} k={k} v={s.lastSample![i + 3]} unit="rad/s" max={4} />)}
          </div>
          <p className="small">{s.wakeLock ? 'Screen kept awake while tracking.' : 'Keep the screen on: browsers pause sensors when the phone locks.'}</p>
        </Card>
      )}
    </div>
  );
}

function Stat({ k, v, warn }: { k: string; v: string; warn?: boolean }) {
  return <div className={`stat ${warn ? 'warn' : ''}`}><small>{k}</small><b>{v}</b></div>;
}
function Axis({ k, v, unit, max }: { k: string; v: number; unit: string; max: number }) {
  const w = Math.min(50, (Math.abs(v) / max) * 50);
  return (
    <div className="axis">
      <span>{k}</span>
      <div className="bar"><i style={{ left: v < 0 ? `${50 - w}%` : '50%', width: `${w}%` }} /></div>
      <code>{v.toFixed(2)} {unit}</code>
    </div>
  );
}
