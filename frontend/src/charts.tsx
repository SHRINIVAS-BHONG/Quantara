import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Interval } from "./api";
import { cents, ticks } from "./format";

export type Domain = [low: number, high: number];

/** One scale for a set of intervals, always including zero, the line between skill and luck. */
export function domainOf(intervals: Interval[]): Domain {
  const low = Math.min(0, ...intervals.map((i) => i.low));
  const high = Math.max(0, ...intervals.map((i) => i.high));
  const pad = (high - low || 0.01) * 0.04;
  return [low - pad, high + pad];
}

const place = (v: number, [low, high]: Domain) => ((v - low) / (high - low)) * 100;

/**
 * An estimate with its 95% range on a shared axis. Coloured when conclusive: by default when the
 * range excludes zero, or as told when a stricter verdict exists.
 */
export function Whisker({ interval, domain, label, conclusive }: {
  interval: Interval;
  domain: Domain;
  label: string;
  conclusive?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { value, low, high } = interval;
  const clear = conclusive ?? (low > 0 || high < 0);
  const color = clear ? "var(--series-1)" : "var(--muted-mark)";
  const x = (v: number) => `${place(v, domain)}%`;
  const text = `${cents(value)}, 95% range ${cents(low)} to ${cents(high)}`;
  return (
    <div
      className="chart"
      tabIndex={0}
      role="img"
      aria-label={`${label}: ${text}`}
      onPointerEnter={() => setOpen(true)}
      onPointerLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      <svg height="38" aria-hidden>
        <line x1={x(0)} x2={x(0)} y1="0" y2="38" stroke="var(--axis)" />
        <line x1={x(low)} x2={x(high)} y1="19" y2="19" stroke={color} strokeWidth="2" strokeLinecap="round" />
        <circle cx={x(value)} cy="19" r={open ? 6 : 5} fill={color} stroke="var(--surface)" strokeWidth="2" />
      </svg>
      {open && (
        <div className="tip" style={{ left: x(value), top: -20, transform: "translateX(-50%)" }}>
          <strong>{cents(value)}</strong> <span className="dim">95% range {cents(low)} to {cents(high)}</span>
        </div>
      )}
    </div>
  );
}

export function WhiskerAxis({ domain }: { domain: Domain }) {
  return (
    <div className="chart" aria-hidden>
      <svg height="18">
        {ticks(...domain, 4).map((t) => (
          <text key={t} x={`${place(t, domain)}%`} y="13" textAnchor="middle">
            {cents(t, 0)}
          </text>
        ))}
      </svg>
    </div>
  );
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

export interface Series {
  name: string;
  color: string;
  values: (number | null)[];
}

const M = { top: 12, right: 16, bottom: 26, left: 52 };

export function LineChart({ labels, series, format, title, height = 240 }: {
  labels: string[];
  series: Series[];
  format: (v: number) => string;
  title: string;
  height?: number;
}) {
  const { ref, width } = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values).filter((v) => v !== null);
  const [low, high] = [Math.min(0, ...all), Math.max(0, ...all)];
  const pad = (high - low || 0.01) * 0.08;
  const domain: Domain = [low < 0 ? low - pad : 0, high + pad];
  const inner = width - M.left - M.right;
  const x = (i: number) => M.left + (labels.length > 1 ? (i / (labels.length - 1)) * inner : inner / 2);
  const y = (v: number) => height - M.bottom - (place(v, domain) / 100) * (height - M.top - M.bottom);
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(inner / 90))));

  const move = (clientX: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const i = Math.round(((clientX - box.left - M.left) / inner) * (labels.length - 1));
    setAt(Math.max(0, Math.min(labels.length - 1, i || 0)));
  };

  return (
    <>
      {series.length > 1 && (
        <div className="key">
          {series.map((s) => (
            <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>
          ))}
        </div>
      )}
      <div
        ref={ref}
        className="chart"
        tabIndex={0}
        role="group"
        aria-label={`${title}. Use the arrow keys to read values.`}
        onPointerMove={(e) => move(e.clientX)}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (!step) return;
          e.preventDefault();
          setAt((i) => Math.max(0, Math.min(labels.length - 1, (i ?? labels.length - 1) + step)));
        }}
      >
        <svg height={height} aria-hidden>
          {ticks(...domain, 4).map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--line)"} />
              <text x={M.left - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text>
            </g>
          ))}
          {labels.map((label, i) => i % every === 0 && (
            <text key={label} x={x(i)} y={height - 6} textAnchor={i === 0 ? "start" : "middle"}>{label}</text>
          ))}
          {at !== null && <line x1={x(at)} x2={x(at)} y1={M.top} y2={height - M.bottom} stroke="var(--axis)" />}
          {series.map((s) => (
            <g key={s.name}>
              <path d={path(s.values, x, y)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
              {at !== null && s.values[at] != null && (
                <circle cx={x(at)} cy={y(s.values[at])} r="5" fill={s.color} stroke="var(--surface)" strokeWidth="2" />
              )}
            </g>
          ))}
        </svg>
        {at !== null && (
          <div className="tip" aria-live="polite" style={{ top: 0, ...(x(at) > width / 2 ? { right: width - x(at) + 12 } : { left: x(at) + 12 }) }}>
            <div className="dim">{labels[at]}</div>
            {series.map((s) => (
              <div key={s.name}>
                <strong>{s.values[at] != null ? format(s.values[at]) : "no data"}</strong>{" "}
                <span className="dim">{s.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function path(values: (number | null)[], x: (i: number) => number, y: (v: number) => number) {
  let pen = "M";
  return values
    .map((v, i) => {
      if (v === null) {
        pen = "M";
        return "";
      }
      const step = `${pen}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = "L";
      return step;
    })
    .join("");
}

/** Forecast probability against how often it happened. On the diagonal, prices mean what they say. */
export function Calibration({ bins }: { bins: { price: number; observed: number; n: number }[] }) {
  const [at, setAt] = useState<number | null>(null);
  const size = 300;
  const [l, b] = [40, 36];
  const x = (p: number) => l + p * (size - l - 10);
  const y = (p: number) => size - b - p * (size - b - 10);
  const active = at === null ? undefined : bins[at];
  return (
    <div className="chart" style={{ maxWidth: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} role="group" aria-label="Market price against how often the event happened">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line x1={x(0)} x2={x(1)} y1={y(t)} y2={y(t)} stroke="var(--line)" />
            <text x={l - 8} y={y(t) + 4} textAnchor="end">{t * 100}%</text>
            <text x={x(t)} y={size - b + 17} textAnchor="middle">{t * 100}%</text>
          </g>
        ))}
        <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} stroke="var(--ink-2)" strokeWidth="1.5" strokeDasharray="6 4" />
        <text x={x(0.5)} y={size - 3} textAnchor="middle">Market price</text>
        {bins.map((bin, i) => (
          <g key={bin.price} tabIndex={0} role="img"
            aria-label={`Price ${(bin.price * 100).toFixed(0)}%, happened ${(bin.observed * 100).toFixed(0)}% of ${bin.n}`}
            onPointerEnter={() => setAt(i)} onPointerLeave={() => setAt(null)}
            onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
            <circle cx={x(bin.price)} cy={y(bin.observed)} r="13" fill="transparent" />
            <circle cx={x(bin.price)} cy={y(bin.observed)} r={at === i ? 6 : 5} fill="var(--series-1)" stroke="var(--surface)" strokeWidth="2" />
          </g>
        ))}
      </svg>
      {active && (
        <div className="tip" style={{ left: 48, top: 0 }}>
          <strong>{(active.observed * 100).toFixed(0)}%</strong>{" "}
          <span className="dim">happened at a price of {(active.price * 100).toFixed(0)}% ({active.n} forecasts)</span>
        </div>
      )}
    </div>
  );
}

export function TableView({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <details>
      <summary>Show as a table</summary>
      <div className="scroll">
        <table>
          <thead><tr>{head.map((h, i) => <th key={h} className={i ? "num" : ""}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>{row.map((cell, j) => <td key={j} className={j ? "num" : ""}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
