import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Interval } from "./api";
import { signed, ticks } from "./format";

export type Domain = [low: number, high: number];

/** One scale for a set of intervals, always including zero, where a fund only matches its index mix. */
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
  const color = clear ? "var(--direct)" : "var(--muted-mark)";
  const x = (v: number) => `${place(v, domain)}%`;
  const text = `${signed(value)}, 95% range ${signed(low)} to ${signed(high)}`;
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
        <circle cx={x(value)} cy="19" r={open ? 7 : 5} fill={color} stroke="var(--surface)" strokeWidth="2" />
      </svg>
      {open && (
        <div className="tip" style={{ left: x(value), top: -20, transform: "translateX(-50%)" }}>
          <strong>{signed(value)}</strong> <span className="dim">95% range {signed(low)} to {signed(high)}</span>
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
            {signed(t, 0)}
          </text>
        ))}
      </svg>
    </div>
  );
}

/** A box beside a point: on its right, else on its left, and never outside the chart it belongs to. */
export function Tip({ x, clear = 12, width, style, children }: { x: number; clear?: number; width: number; style?: CSSProperties; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState(0);
  useLayoutEffect(() => setOwn(ref.current?.offsetWidth ?? 0));
  const left = x + clear + own <= width ? x + clear : x - clear - own;
  return <div ref={ref} className="tip" aria-live="polite" style={{ left: Math.max(0, Math.min(left, width - own)), ...style }}>{children}</div>;
}

export function useWidth() {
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
  /** Drawn quietly, behind the line the chart is about. */
  quiet?: boolean;
  /** Written after the line's last point. */
  end?: string;
}

const M = { top: 20, right: 16, bottom: 28, left: 72 };

/**
 * Lines over time. `gap` shades what lies between the first two, for when the difference is the story.
 * With `onRead` the page shows the values itself, and no box follows the pointer.
 */
export function LineChart({ labels, series, format, say = format, title, height = 260, gap = false, zero, onRead }: {
  labels: string[];
  series: Series[];
  format: (v: number) => string;
  say?: (v: number) => string;
  title: string;
  height?: number;
  gap?: boolean;
  /** What the zero line stands for. */
  zero?: string;
  onRead?: (at: number | null) => void;
}) {
  const { ref, width } = useWidth();
  const [pointed, setAt] = useState<number | null>(null);
  // The years can shrink while the pointer rests on one that is no longer there.
  const at = pointed === null ? null : Math.min(pointed, labels.length - 1);
  const read = (i: number | null) => {
    setAt(i);
    onRead?.(i);
  };
  const last = labels.length - 1;
  const all = series.flatMap((s) => s.values).filter((v) => v !== null);
  const [low, high] = [Math.min(0, ...all), Math.max(0, ...all)];
  const pad = (high - low || 0.01) * 0.08;
  const domain: Domain = [low < 0 ? low - pad : 0, high + pad];
  // A value written after the last point gets its own room there, where no line can cross it.
  const right = series.some((s) => s.end) ? 92 : M.right;
  const inner = width - M.left - right;
  const x = (i: number) => M.left + (last ? (i / last) * inner : inner / 2);
  const y = (v: number) => height - M.bottom - (place(v, domain) / 100) * (height - M.top - M.bottom);
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(inner / 84))));
  const [upper, lower] = series;
  const quietFirst = [...series].sort((a, b) => Number(b.quiet ?? false) - Number(a.quiet ?? false));

  const move = (clientX: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const i = Math.round(((clientX - box.left - M.left) / inner) * last);
    read(Math.max(0, Math.min(last, i || 0)));
  };

  return (
    <div>
      {series.length > 1 && (
        <div className="key">
          {series.map((s) => (
            <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>
          ))}
        </div>
      )}
      <div
        ref={ref}
        className="chart lines-chart"
        tabIndex={0}
        role="group"
        aria-label={`${title}. Use the arrow keys to read values.`}
        onPointerMove={(e) => move(e.clientX)}
        onPointerLeave={() => read(null)}
        onBlur={() => read(null)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (!step) return;
          e.preventDefault();
          read(Math.max(0, Math.min(last, (at ?? last) + step)));
        }}
      >
        <svg height={height} aria-hidden>
          {ticks(...domain, 4).map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--line)"} />
              <text x={M.left - 10} y={y(t) + 4} textAnchor="end">{format(t)}</text>
            </g>
          ))}
          {zero && <text x={width - right} y={y(0) + (low < 0 ? 16 : -8)} textAnchor="end">{zero}</text>}
          {labels.map((label, i) => i % every === 0 && (
            <text key={label} x={x(i)} y={height - 6} textAnchor={i === 0 && last ? "start" : x(i) > width - 34 ? "end" : "middle"}>{label}</text>
          ))}
          {gap && upper && lower && <path className="gap" d={between(upper.values, lower.values, x, y)} fill="var(--regular)" />}
          {at !== null && <line x1={x(at)} x2={x(at)} y1={M.top} y2={height - M.bottom} stroke="var(--axis)" />}
          {quietFirst.map((s) => {
            const value = s.values[at ?? last];
            return (
              <g key={s.name} opacity={s.quiet ? 0.75 : 1}>
                <path className="line" pathLength="1" d={path(s.values, x, y)} fill="none" stroke={s.color} strokeWidth={s.quiet ? 2 : 3} strokeLinejoin="round" strokeLinecap="round" />
                {value != null && (at !== null || !s.quiet) && (
                  <circle cx={x(at ?? last)} cy={y(value)} r={at === null ? 4 : 5} fill={s.color} stroke="var(--surface)" strokeWidth={at === null ? 0 : 2} />
                )}
                {s.end && at === null && value != null && (
                  <text className="end" x={x(last) + 12} y={y(value) + 5}>{s.end}</text>
                )}
              </g>
            );
          })}
        </svg>
        {at !== null && !onRead && (
          <Tip x={x(at)} width={width} style={{ top: 0 }}>
            <div className="dim">{labels[at]}</div>
            {series.map((s) => (
              <div key={s.name} className="tip-row">
                <i style={{ background: s.color }} />
                <strong>{s.values[at] != null ? say(s.values[at]) : "no data"}</strong>
                <span className="dim">{s.name}</span>
              </div>
            ))}
          </Tip>
        )}
      </div>
    </div>
  );
}

/** The area enclosed by two lines, wherever both have a value. */
function between(a: (number | null)[], b: (number | null)[], x: (i: number) => number, y: (v: number) => number): string {
  const both = a.flatMap((v, i) => (v != null && b[i] != null ? [i] : []));
  if (both.length < 2) return "";
  const point = (i: number, v: number) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  return `M${both.map((i) => point(i, a[i]!)).join("L")}L${both.reverse().map((i) => point(i, b[i]!)).join("L")}Z`;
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
