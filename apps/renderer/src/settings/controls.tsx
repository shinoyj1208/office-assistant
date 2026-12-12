// Small building blocks shared by the Settings screens.
import { createContext, useContext, type ReactNode } from 'react';

/** The settings search text; rows that don't match it hide themselves. */
export const QueryCtx = createContext('');

export function matches(q: string, ...texts: (string | undefined)[]) {
  if (!q) return true;
  const n = q.toLowerCase();
  return texts.some((t) => t?.toLowerCase().includes(n));
}

export function Row({ title, desc, children, keywords }: { title: string; desc?: ReactNode; children?: ReactNode; keywords?: string }) {
  const q = useContext(QueryCtx);
  if (!matches(q, title, typeof desc === 'string' ? desc : '', keywords)) return null;
  return (
    <div className="row">
      <div className="row-text">
        <div className="row-title">{title}</div>
        {desc ? <div className="row-desc">{desc}</div> : null}
      </div>
      <div className="row-control">{children}</div>
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}
