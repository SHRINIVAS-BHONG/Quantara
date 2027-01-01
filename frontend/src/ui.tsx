import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Verdict } from "./api";
import { CutOff } from "./guide";
import { isSealed } from "./seal";

const VERDICTS: Record<Verdict, { label: string; color: string; mark: ReactNode }> = {
  ahead: { label: "Beats index funds", color: "var(--good)", mark: <path d="M3 7.5 6 10.5 11 4" /> },
  unproven: { label: "Could be luck", color: "var(--axis)", mark: <path d="M3 7h8" /> },
  behind: { label: "Trails index funds", color: "var(--critical)", mark: <path d="M4 4l6 6M10 4l-6 6" /> },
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

/** Why something is missing. While a statement is open the reason is always the same, and so is the way out. */
export function Problem({ children }: { children: string }) {
  return isSealed() ? <CutOff /> : <p className="notice" role="alert">{children}</p>;
}

/** `page` is for a whole page that waits on one answer: it brings its own layout. */
export function Load<T>({ state, page = false, children }: {
  state: { data?: T; error?: string; loading: boolean };
  page?: boolean;
  children: (data: T) => ReactNode;
}) {
  const wait = state.error ? <Problem>{state.error}</Problem> : !state.data ? <p className="dim">Loading…</p> : null;
  if (wait || !state.data) return page ? <Hero field="plain">{wait}</Hero> : wait;
  if (page) return <>{children(state.data)}</>;
  return <div className={state.loading ? "stack busy" : "stack"}>{children(state.data)}</div>;
}

export function Stats({ items }: { items: [label: string, value: ReactNode, note?: ReactNode][] }) {
  return (
    <dl className="stats">
      {items.map(([label, value, note]) => (
        <div key={label}><dt>{label}</dt><dd>{value}{note && <span className="note">{note}</span>}</dd></div>
      ))}
    </dl>
  );
}

/** The two plans have one colour each. The top of a page wears the colour of the plan it is about. */
export type Field = "regular" | "direct" | "plain";

export function Hero({ field, children }: { field: Field; children: ReactNode }) {
  useLayoutEffect(() => {
    document.documentElement.dataset.field = field;
    return () => {
      document.documentElement.dataset.field = "plain";
    };
  }, [field]);
  return <div className="hero"><div className="shell">{children}</div></div>;
}

const still = () => typeof matchMedia !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Changes the page with one wipe from the old to the new, where the browser can. */
export function wipe(change: () => void): void {
  const update = () => {
    flushSync(change);
    window.scrollTo?.({ top: 0, behavior: "instant" });
  };
  if (still() || !document.startViewTransition) update();
  else document.startViewTransition(update);
}

/** A number that runs to its new value. Shows the final value at once where motion is unwanted. */
export function Running({ value, children }: { value: number; children: (value: number) => string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (still()) {
      from.current = value;
      setShown(value);
      return;
    }
    const [start, begin] = [from.current, performance.now()];
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - begin) / 450);
      from.current = start + (value - start) * (1 - (1 - t) ** 3);
      setShown(from.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{children(shown)}</>;
}

export function Slider({ label, value, min, max, step = 1, say, onChange }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  say: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="slider">
      <span>{label}</span>
      {/* Not an <output>: that would take the label, and leave the slider without a name. */}
      <strong aria-hidden>{say(value)}</strong>
      <input
        type="range" min={min} max={max} step={step} value={value} aria-valuetext={say(value)}
        style={{ "--at": `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

export function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <button className="copy no-print" aria-label={label} onClick={() => navigator.clipboard.writeText(text).then(() => setDone(true), () => undefined)}>
      <span aria-live="polite">{done ? "Copied" : "Copy"}</span>
    </button>
  );
}
