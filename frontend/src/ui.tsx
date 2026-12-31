import type { ReactNode } from "react";
import type { Verdict } from "./api";

const VERDICTS: Record<Verdict, { label: string; color: string; mark: ReactNode }> = {
  skilled: { label: "Skilled", color: "var(--good)", mark: <path d="M3 7.5 6 10.5 11 4" /> },
  unproven: { label: "Unproven", color: "var(--axis)", mark: <path d="M3 7h8" /> },
  losing: { label: "Losing", color: "var(--critical)", mark: <path d="M4 4l6 6M10 4l-6 6" /> },
};

export function VerdictMark({ verdict }: { verdict: Verdict }) {
  const v = VERDICTS[verdict];
  return (
    <span className="verdict">
      <svg width="14" height="14" aria-hidden fill="none" stroke={v.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {v.mark}
      </svg>
      {v.label}
    </span>
  );
}

export function Load<T>({ state, children }: {
  state: { data?: T; error?: string; loading: boolean };
  children: (data: T) => ReactNode;
}) {
  if (state.error) return <p className="notice" role="alert">{state.error}</p>;
  if (!state.data) return <p className="dim">Loading…</p>;
  return <div className={state.loading ? "stack busy" : "stack"}>{children(state.data)}</div>;
}

export function Stats({ items }: { items: [label: string, value: ReactNode][] }) {
  return (
    <dl className="stats">
      {items.map(([label, value]) => (
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  );
}
