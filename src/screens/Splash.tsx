import { Logo } from '../components/ui';

export default function Splash() {
  return (
    <div className="splash" role="status" aria-label="Loading trackapp">
      <div className="splash-top">
        <Logo size={84} />
        <h1>trackapp</h1>
        <p>Your movement, kept on your phone</p>
      </div>
      <svg className="splash-art" viewBox="0 0 360 260" aria-hidden="true">
        <path d="M30 210c50-10 60-80 120-90s70 60 130 30 50-90 60-110" fill="none" stroke="#C9A14A" strokeWidth="6" strokeLinecap="round" strokeDasharray="2 14" />
        <circle cx="30" cy="210" r="9" fill="#1B6A6B" /><circle cx="340" cy="40" r="12" fill="#1B6A6B" />
      </svg>
      <div className="splash-wave">
        <svg viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40C110 0 190 80 290 40S380 10 400 16V120H0z" fill="#2F8C8A" opacity=".45" /><path d="M0 60C90 10 160 110 260 60S380 20 400 30V120H0z" fill="#1B6A6B" /></svg>
        <div className="splash-foot"><span className="spinner" />Loading…</div>
      </div>
    </div>
  );
}
