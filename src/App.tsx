import { useEffect, useState } from 'react';
import Splash from './screens/Splash';
import Consent from './screens/Consent';
import Track from './screens/Track';
import History from './screens/History';
import Data from './screens/Data';
import Settings from './screens/Settings';
import { Icon } from './components/ui';
import { consentGiven, tracker, useTracker } from './lib/tracker';
import { setFlag, loadSettings } from './lib/settings';

const TABS = [['track', 'Track'], ['history', 'History'], ['data', 'Data'], ['settings', 'Settings']] as const;
type Tab = typeof TABS[number][0];
const fromHash = (): Tab => { const h = location.hash.slice(1); return (TABS.some(([k]) => k === h) ? h : 'track') as Tab; };

export default function App() {
  const [splash, setSplash] = useState(true);
  const [consent, setConsent] = useState(consentGiven());
  const [tab, setTab] = useState<Tab>(fromHash());
  const [msg, setMsg] = useState<string | null>(null);
  const t = useTracker();

  useEffect(() => { tracker.applySettings(loadSettings()); const id = setTimeout(() => setSplash(false), 1300); return () => clearTimeout(id); }, []);
  useEffect(() => { const f = () => setTab(fromHash()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => { if (!msg) return; const id = setTimeout(() => setMsg(null), 2600); return () => clearTimeout(id); }, [msg]);
  const go = (k: string) => { try { history.replaceState(null, '', '#' + k); } catch { /* sandboxed */ } setTab(k as Tab); window.scrollTo(0, 0); };

  if (splash) return <Splash />;
  if (!consent) return <Consent onAccept={() => { setFlag('consent', new Date().toISOString()); setConsent(true); }} />;

  return (
    <div className="app">
      <main>
        {tab === 'track' && <Track go={go} />}
        {tab === 'history' && <History />}
        {tab === 'data' && <Data toast={setMsg} />}
        {tab === 'settings' && <Settings toast={setMsg} onWithdraw={() => setConsent(false)} />}
      </main>
      {msg && <div className="toast" role="status">{msg}</div>}
      <nav className="tabs" aria-label="Main">
        {TABS.map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => go(k)}>
            <Icon name={k} />{l}{k === 'track' && t.status === 'tracking' && <span className="live" aria-label="tracking" />}
          </button>
        ))}
      </nav>
    </div>
  );
}
