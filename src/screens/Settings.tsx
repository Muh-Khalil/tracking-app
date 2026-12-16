import { useState } from 'react';
import { Card, Dialog, Toggle } from '../components/ui';
import { loadSettings, saveSettings, setFlag, type Settings as S } from '../lib/settings';
import { tracker, useTracker } from '../lib/tracker';
import { clearAll } from '../lib/db';
import { CUSTOM_MODEL_NAME } from '../model/customModel';
import { PLACEHOLDER_LABEL } from '../model/predictor';

export default function Settings({ toast, onWithdraw }: { toast: (m: string) => void; onWithdraw: () => void }) {
  const [s, setS] = useState<S>(loadSettings());
  const [test, setTest] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);
  const t = useTracker();
  const up = (p: Partial<S>) => { const n = { ...s, ...p }; setS(n); saveSettings(n); if (t.status !== 'idle') tracker.applySettings(n); };

  async function testEndpoint() {
    setTest('Testing…');
    try {
      const w = Array.from({ length: 128 }, (_, i) => [0, 1, 0, 0.01 * Math.sin(i), 0, 0]);
      const r = await fetch(s.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ window: w }) });
      const j = await r.json();
      setTest(r.ok ? `OK: got “${j.label}” (${Math.round((j.confidence ?? 0) * 100)}%)` : `HTTP ${r.status}`);
    } catch (e: any) { setTest(`Failed: ${e?.message ?? e}. Check the address, HTTPS and CORS.`); }
  }

  return (
    <div className="screen settings">
      <header className="top"><div><h1>Settings</h1><p className="sub">Saved on this phone</p></div></header>

      <Card title="Location">
        <label className="field" htmlFor="gpsi"><span><b>Save a GPS point every</b><output>{s.gpsIntervalSec} s</output></span>
          <input id="gpsi" type="range" min={1} max={60} value={s.gpsIntervalSec} onChange={(e) => up({ gpsIntervalSec: +e.target.value })} /></label>
        <label className="field" htmlFor="acc"><span><b>Ignore fixes less accurate than</b><output>{s.maxAccuracyM} m</output></span>
          <input id="acc" type="range" min={10} max={100} step={5} value={s.maxAccuracyM} onChange={(e) => up({ maxAccuracyM: +e.target.value })} /></label>
        <Toggle id="raw" label="Show raw GPS path in History" hint="Off shows the Kalman-smoothed path" checked={s.showRaw} onChange={(v) => up({ showRaw: v })} />
      </Card>

      <Card title="Activity model">
        <div className="radios" role="radiogroup">
          {([['placeholder', 'Not connected yet', `Windows are stored as “${PLACEHOLDER_LABEL}”`], ['http', 'Model server', 'POST each window to an endpoint'], ['custom', 'In-app model', CUSTOM_MODEL_NAME]] as const).map(([v, l, h]) => (
            <label key={v} className={`radio ${s.predictorMode === v ? 'on' : ''}`}>
              <input type="radio" name="pm" checked={s.predictorMode === v} onChange={() => up({ predictorMode: v })} />
              <span><b>{l}</b><small>{h}</small></span>
            </label>
          ))}
        </div>
        {s.predictorMode === 'http' && <>
          <label className="field" htmlFor="ep"><span><b>Endpoint</b></span>
            <input id="ep" type="url" inputMode="url" value={s.endpoint} onChange={(e) => up({ endpoint: e.target.value.trim() })} placeholder="https://your-server/predict" /></label>
          <button className="btn soft block" onClick={testEndpoint}>Test with a sample window</button>
          {test && <p className="small" role="status">{test}</p>}
        </>}
        <Toggle id="spd" label="GPS speed rule" hint="Over 8 m/s for 30 s counts as vehicle" checked={s.speedRule} onChange={(v) => up({ speedRule: v })} />
      </Card>

      <Card title="Testing">
        <Toggle id="demo" label="Simulated sensors" hint="Fake GPS and motion for a computer or the preview. Takes effect on next Start." checked={s.demo} onChange={(v) => up({ demo: v })} />
      </Card>

      <Card title="Privacy">
        <p className="small">Withdrawing consent stops tracking, deletes all stored data and returns to the consent screen.</p>
        <button className="btn danger block" onClick={() => setAsk(true)}>Withdraw consent and delete data</button>
      </Card>
      <p className="foot">trackapp 1.0 · Map data © OpenStreetMap contributors</p>

      {ask && <Dialog title="Withdraw consent?" danger confirm="Withdraw and delete" body="Tracking stops and all data on this phone is deleted."
        onConfirm={async () => { await tracker.stop(); await clearAll(); setFlag('consent', null); toast('Consent withdrawn'); onWithdraw(); }} onClose={() => setAsk(false)} />}
    </div>
  );
}
