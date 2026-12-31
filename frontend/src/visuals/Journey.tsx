import { useState } from "react";
import { ticks, day as say, rupees, rupeesRound } from "../format";
import { Tip, useWidth } from "../charts";
import type { Point, Step } from "../planner";

const [TOP, BOTTOM, LEFT, HEIGHT] = [12, 28, 72, 250];

/** A column with rounded top corners. Only the end that carries the value is rounded. */
function column(x: number, y: number, w: number, h: number, round: boolean): string {
  const r = round ? Math.min(4, w / 2, h) : 0;
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** Money leaving Regular for Direct, date by date. Picking a date shows its step below. */
export function Journey({ path, steps, picked, onPick }: { path: Point[]; steps: Step[]; picked: string | null; onPick: (day: string) => void }) {
  const { ref, width } = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const high = Math.max(...path.map((p) => p.regular + p.direct)) * 1.05;
  const band = (width - LEFT) / path.length;
  const bar = Math.min(28, band * 0.68);
  const y = (v: number) => HEIGHT - BOTTOM - (v / high) * (HEIGHT - TOP - BOTTOM);
  const every = Math.max(1, Math.ceil(46 / band));
  const point = at === null ? null : path[at]!;
  const step = point && steps.find((s) => s.day === point.day);
  const label = (p: Point, i: number) => (i === 0 ? "Now" : i === path.length - 1 ? "End" : p.day.slice(0, 4));

  return (
    <div>
      <div className="key">
        <span><i style={{ background: "var(--regular)" }} />In Regular plans</span>
        <span><i style={{ background: "var(--direct)" }} />In Direct plans</span>
      </div>
      <div className="chart" ref={ref} onPointerLeave={() => setAt(null)}>
        <svg height={HEIGHT} aria-hidden>
          {ticks(0, high, 4).map((t) => (
            <g key={t}>
              <line x1={LEFT} x2={width} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--line)"} />
              <text x={LEFT - 10} y={y(t) + 4} textAnchor="end">{rupeesRound(t)}</text>
            </g>
          ))}
          {path.map((p, i) => {
            const left = LEFT + i * band + (band - bar) / 2;
            const [direct, all] = [y(p.direct), y(p.direct + p.regular)];
            const both = p.regular > high / 400 && p.direct > high / 400;
            return (
              <g key={p.day} className={at === i || picked === p.day ? "col on" : "col"}>
                <rect className="band" x={LEFT + i * band} width={band} y={TOP} height={HEIGHT - TOP - BOTTOM} rx="4" />
                {p.direct > high / 400 && <path d={column(left, direct, bar, y(0) - direct, !both)} fill="var(--direct)" />}
                {p.regular > high / 400 && <path d={column(left, all, bar, Math.max(1, (both ? direct - 2 : y(0)) - all), true)} fill="var(--regular)" />}
                {i % every === 0 && <text x={LEFT + (i + 0.5) * band} y={HEIGHT - 8} textAnchor="middle">{label(p, i)}</text>}
              </g>
            );
          })}
        </svg>
        <div className="hits" style={{ left: LEFT }}>
          {path.map((p, i) => {
            const s = steps.find((x) => x.day === p.day);
            const text = `${i === path.length - 1 ? "At the end, " : ""}${say(p.day)}: ${rupees(p.regular)} in Regular, ${rupees(p.direct)} in Direct${s ? `. Switches ${rupees(s.worth)}` : ""}`;
            return <button key={p.day} aria-label={text} aria-disabled={!s} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => s && onPick(p.day)} />;
          })}
        </div>
        {point && at !== null && (
          <Tip x={LEFT + (at + 0.5) * band} clear={band / 2 + 8} width={width} style={{ top: 0 }}>
            <div className="dim">{say(point.day)}</div>
            <div className="tip-row"><i style={{ background: "var(--regular)" }} /><strong>{rupees(point.regular)}</strong><span className="dim">in Regular</span></div>
            <div className="tip-row"><i style={{ background: "var(--direct)" }} /><strong>{rupees(point.direct)}</strong><span className="dim">in Direct</span></div>
            {step && <div>Switches {rupees(step.worth)}, {step.tax < 1 ? "no tax" : `${rupees(step.tax)} tax`}</div>}
          </Tip>
        )}
      </div>
    </div>
  );
}
