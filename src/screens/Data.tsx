import { useEffect, useState } from 'react';
import { Card, Dialog, Icon, KNOWN_LABELS, actColor, actName } from '../components/ui';
import * as store from '../lib/db';
import { buildExports, download, fmtBytes, storageUse } from '../lib/exporter';
import { tracker, useTracker } from '../lib/tracker';
import { addSampleDay } from '../lib/sampleDay';
import { loadSettings } from '../lib/settings';

export default function Data({ toast }: { toast: (m: string) => void }) {
  const s = useTracker();
  const [c, setC] = useState({ sessions: 0, points: 0, activities: 0, recordings: 0 });
  const [use, setUse] = useState<{ usage: number; quota: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [ask, setAsk] = useState<null | 'all' | 'rec'>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => { store.counts().then(setC); storageUse().then(setUse); navigator.storage?.persisted?.().then(setPersisted).catch(() => {}); };
  useEffect(refresh, [s.pointsSaved, s.recordedSamples]);

  const pct = use && use.quota ? (use.usage / use.quota) * 100 : 0;
  const stamp = store.localDay(Date.now());

  async function exp(kind: 'points' | 'activities' | 'recordings' | 'json') {
    setBusy(true);
    try {
      const e = await buildExports();
      if (kind === 'json') download(`trackapp-${stamp}.json`, e.json, 'application/json');
      else download(`trackapp-${kind}-${stamp}.csv`, e[kind], 'text/csv');
      toast('Export started');
    } catch { toast('Export failed'); } finally { setBusy(false); }
  }
  async function copyJson() {
    try { const e = await buildExports(); await navigator.clipboard.writeText(e.json); toast('JSON copied'); }
    catch { toast('Copy was blocked by the browser'); }
  }
  async function clear(which: 'all' | 'rec') {
    if (which === 'all') { await tracker.stop(); await store.clearAll(); await tracker.loadToday(); }
    else await store.clearAll(['recordings']);
    refresh(); toast(which === 'all' ? 'All data cleared' : 'Recordings cleared');
  }

  return (
    <div className="screen data">
      <header className="top"><div><h1>Your data</h1><p className="sub">Stored only in this browser on this phone</p></div></header>

      <Card title="Storage">
        <div className="meter" aria-label={`Storage used ${pct.toFixed(1)}%`}><i style={{ width: `${Math.max(1, Math.min(100, pct))}%` }} className={pct > 80 ? 'hot' : ''} /></div>
        <p className="small">{use ? `${fmtBytes(use.usage)} used of ${fmtBytes(use.quota)} available` : 'Storage size not reported by this browser'}{persisted === false && ' · may be cleared by the browser when space is low'}</p>
        {pct > 80 && <p className="act-err">Storage is over 80% full. Export and clear old data.</p>}
        <dl className="counts">
          <div><dt>Sessions</dt><dd>{c.sessions}</dd></div><div><dt>GPS points</dt><dd>{c.points}</dd></div>
          <div><dt>Activity segments</dt><dd>{c.activities}</dd></div><div><dt>Recording chunks</dt><dd>{c.recordings}</dd></div>
        </dl>
      </Card>

      <Card title="Export">
        <div className="grid2">
          <button className="btn soft" disabled={busy} onClick={() => exp('points')}><Icon name="download" size={18} />GPS points CSV</button>
          <button className="btn soft" disabled={busy} onClick={() => exp('activities')}><Icon name="download" size={18} />Activities CSV</button>
          <button className="btn soft" disabled={busy} onClick={() => exp('recordings')}><Icon name="download" size={18} />Recordings CSV</button>
          <button className="btn primary" disabled={busy} onClick={() => exp('json')}><Icon name="download" size={18} />Everything JSON</button>
        </div>
        <button className="btn ghost block" onClick={copyJson}><Icon name="copy" size={18} />Copy JSON to clipboard</button>
      </Card>

      <Card title="Recording mode" aside={s.recordLabel ? <span className="pill rec"><span className="dot" />Recording</span> : undefined}>
        <p className="small">Saves raw 50 Hz accelerometer and gyroscope samples with the label you pick, for building your training set. Tracking must be on.</p>
        <div className="chips" role="radiogroup" aria-label="Recording label">
          {KNOWN_LABELS.map((l) => (
            <button key={l} role="radio" aria-checked={s.recordLabel === l} className={`chip ${s.recordLabel === l ? 'on' : ''}`}
              disabled={s.status !== 'tracking'} onClick={() => tracker.setRecordLabel(s.recordLabel === l ? null : l)}>
              <i style={{ background: actColor(l) }} />{actName(l)}
            </button>
          ))}
        </div>
        {s.recordLabel && <p className="small">{(s.recordedSamples / 50 / 60).toFixed(1)} min saved for “{actName(s.recordLabel)}”. Tap the label again to stop.</p>}
        {s.status !== 'tracking' && <p className="small muted">Start tracking on the Track tab to record.</p>}
        <button className="btn ghost block" disabled={!c.recordings} onClick={() => setAsk('rec')}>Clear recordings only</button>
      </Card>

      <Card title="Clear data">
        <p className="small">Deletes every session, GPS point, activity and recording from this phone. Export first if you want a copy.</p>
        <button className="btn danger block" onClick={() => setAsk('all')}><Icon name="trash" size={18} />Clear all data</button>
        {loadSettings().demo && <button className="btn ghost block" onClick={async () => { await addSampleDay(); refresh(); toast('Sample day added for yesterday: see History'); }}>Add a sample day (demo)</button>}
      </Card>

      {ask && <Dialog title={ask === 'all' ? 'Clear all data?' : 'Clear recordings?'} danger confirm="Delete"
        body={ask === 'all' ? 'Tracking stops and everything stored by trackapp on this phone is deleted. This cannot be undone.' : 'All Recording mode samples are deleted. Routes and activities stay.'}
        onConfirm={() => clear(ask)} onClose={() => setAsk(null)} />}
    </div>
  );
}
