import { useState } from 'react';
import { Icon, Logo } from '../components/ui';

const ITEMS = [
  { icon: 'gps', t: 'Location (GPS)', d: 'Latitude, longitude, accuracy and speed, one point every few seconds while tracking is on.' },
  { icon: 'pulse', t: 'Motion sensors', d: 'Accelerometer and gyroscope at 50 Hz, used to recognise your activity.' },
  { icon: 'phone', t: 'Stored only on this phone', d: 'Everything is saved in this browser. There is no account and no cloud database.' },
  { icon: 'shield', t: 'You stay in control', d: 'Tracking runs only after you tap Start. Pause or stop any time, export your data, or clear it.' },
];

export default function Consent({ onAccept }: { onAccept: () => void }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="consent">
      <div className="consent-wave" aria-hidden="true">
        <svg viewBox="0 0 400 140" preserveAspectRatio="none"><path d="M0 0H400V96C320 140 250 60 150 104S40 122 0 112z" fill="#2F8C8A" opacity=".4" /><path d="M0 0H400V80C320 130 240 40 140 90S30 110 0 100z" fill="#1B6A6B" /><path d="M260 0H400V40C360 70 300 30 260 0z" fill="#2F8C8A" /></svg>
      </div>
      <div className="consent-body">
        <Logo size={56} />
        <h1>Before you start</h1>
        <p className="lead">trackapp records where you go and how you move, only when you ask it to.</p>
        <ul className="consent-list">
          {ITEMS.map((i) => (
            <li key={i.t}><span className="ic"><Icon name={i.icon} /></span><div><b>{i.t}</b><p>{i.d}</p></div></li>
          ))}
        </ul>
        <p className="note">If you connect an activity model server in Settings, 2.56-second motion windows (no location) are sent to it for a label.</p>
        <label className="check">
          <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
          <span>I understand and agree to this data being collected on my phone.</span>
        </label>
        <button className="btn primary block" disabled={!ok} onClick={onAccept}>Continue <span aria-hidden="true">→</span></button>
      </div>
    </div>
  );
}
