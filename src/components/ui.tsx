import type { ReactNode } from 'react';
import { KNOWN_LABELS, PLACEHOLDER_LABEL, UNKNOWN_LABEL } from '../model/predictor';

export const ACT_COLORS: Record<string, string> = {
  walking: '#1F9E89', running: '#E4572E', sitting: '#3D5A80', standing: '#8E7DBE',
  stairs: '#C9A14A', vehicle: '#2B2D42', still: '#5C7C99', [PLACEHOLDER_LABEL]: '#8DB9B8', [UNKNOWN_LABEL]: '#B5C4C6',
};
export const actColor = (l: string) => ACT_COLORS[l] ?? '#9AA5A4';
export const actName = (l: string) => l === PLACEHOLDER_LABEL ? 'Model not connected' : l === UNKNOWN_LABEL ? 'Unknown' : l.charAt(0).toUpperCase() + l.slice(1);
export { KNOWN_LABELS };

export function Logo({ size = 56 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <rect width="512" height="512" rx="128" fill="#1B6A6B" />
      <path d="M120 360c60-10 70-90 130-100s80 60 142 20" fill="none" stroke="#E2BE6A" strokeWidth="30" strokeLinecap="round" />
      <circle cx="392" cy="280" r="34" fill="#fff" /><circle cx="120" cy="360" r="22" fill="#fff" />
      <path d="M256 96c-48 0-86 38-86 86 0 62 86 140 86 140s86-78 86-140c0-48-38-86-86-86z" fill="#fff" />
      <circle cx="256" cy="182" r="32" fill="#1B6A6B" />
    </svg>
  );
}

const P: Record<string, string> = {
  track: 'M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z',
  history: 'M13 3a9 9 0 0 0-9 9H1l4 4 4-4H6a7 7 0 1 1 2.05 4.95l-1.41 1.41A9 9 0 1 0 13 3zm-1 5v5l4.25 2.52.77-1.28-3.52-2.09V8z',
  data: 'M5 4h14a1 1 0 0 1 1 1v3H4V5a1 1 0 0 1 1-1zm-1 6h16v4H4zm0 6h16v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z',
  settings: 'M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.6 7.6 0 0 0-1.7-1L15 3h-4l-.4 2.7a7.6 7.6 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1L11 21h4l.4-2.7c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z',
  play: 'M8 5v14l11-7z', pause: 'M7 5h4v14H7zm6 0h4v14h-4z', stop: 'M6 6h12v12H6z',
  gps: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm9 3h-2.07A7 7 0 0 0 13 5.07V3h-2v2.07A7 7 0 0 0 5.07 11H3v2h2.07A7 7 0 0 0 11 18.93V21h2v-2.07A7 7 0 0 0 18.93 13H21zm-9 6a5 5 0 1 1 0-10 5 5 0 0 1 0 10z',
  pulse: 'M3 12h4l3-8 4 16 3-8h4', shield: 'M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5z',
  phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm0 3v14h10V5z',
  download: 'M12 3v10m0 0 4-4m-4 4-4-4M4 17v3h16v-3', trash: 'M6 7h12l-1 14H7zM9 4h6l1 2H8z',
  copy: 'M8 8h11v13H8zM5 3h11v3H7v10H5z', rec: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
};
const STROKED = new Set(['pulse', 'download']);
export function Icon({ name, size = 22 }: { name: keyof typeof P | string; size?: number }) {
  const stroked = STROKED.has(name);
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill={stroked ? 'none' : 'currentColor'}
      stroke={stroked ? 'currentColor' : 'none'} strokeWidth={stroked ? 2 : 0} strokeLinecap="round" strokeLinejoin="round">
      <path d={P[name]} />
    </svg>
  );
}

export function Card({ children, className = '', title, aside }: { children: ReactNode; className?: string; title?: string; aside?: ReactNode }) {
  return (
    <section className={`card ${className}`}>
      {title && <div className="card-h"><h2>{title}</h2>{aside}</div>}
      {children}
    </section>
  );
}

export function Toggle({ checked, onChange, label, hint, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; id: string }) {
  return (
    <label className="row toggle" htmlFor={id}>
      <span><b>{label}</b>{hint && <small>{hint}</small>}</span>
      <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
    </label>
  );
}

export function Dialog({ title, body, confirm, danger, onConfirm, onClose }: { title: string; body: ReactNode; confirm: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <div className="dialog-b">{body}</div>
        <div className="dialog-a">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={() => { onConfirm(); onClose(); }}>{confirm}</button>
        </div>
      </div>
    </div>
  );
}
