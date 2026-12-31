import { useState } from "react";
import { TableView, Tip, useWidth } from "../charts";
import { count, day as say, rupees, units } from "../format";
import { costOf, type Holding } from "../planner";

export interface Piece {
  bought: string;
  /** Position in the plan's dates, or null when these units are never switched. */
  when: number | null;
  units: number;
  worth: number;
  gain: number;
}

/** Every purchase still held, oldest first, split where a switch takes only part of it. Valued today. */
export function pieces(holding: Holding, cuts: number[]): Piece[] {
  return holding.lots.flatMap((lot, i) => {
    const gain = lot.units * holding.price - costOf(lot, holding.price);
    const piece = (share: number, when: number | null): Piece => ({
      bought: lot.date, when, units: lot.units * share, worth: lot.units * holding.price * share, gain: gain * share,
    });
    let done = 0;
    const out = cuts.flatMap((cut, t) => {
      const upTo = Math.min(1, Math.max(0, cut - i));
      const share = upTo - done;
      done = Math.max(done, upTo);
      return share > 1e-6 ? [piece(share, t)] : [];
    });
    return done < 1 - 1e-6 ? [...out, piece(1 - done, null)] : out;
  });
}

const HEIGHT = 72;

/**
 * One fund as a queue. Width is value and the filled height is the part that is gain, so the filled
 * area is what counts for tax.
 */
export function Queue({ name, holding, cuts, days, order }: {
  name: string;
  holding: Holding;
  cuts: number[];
  days: string[];
  /** Dates on which anything moves, so that colour means "first step", "second step", "later". */
  order: number[];
}) {
  const { ref, width } = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const all = pieces(holding, cuts);
  const total = all.reduce((sum, p) => sum + p.worth, 0);
  const space = width / all.length > 6 ? 2 : width / all.length > 3 ? 1 : 0;
  let left = 0;
  const placed = all.map((p) => {
    const w = (p.worth / total) * width;
    const box = { ...p, x: left, w };
    left += w;
    return box;
  });
  const colour = (when: number | null) =>
    when === null ? "var(--regular)" : `var(--step-${Math.min(3, order.indexOf(when) + 1)})`;
  const plan = (when: number | null) => (when === null ? "Stays in Regular" : `Switch ${when === 0 ? "now" : `on ${say(days[when]!)}`}`);
  const seen = at === null ? null : placed[Math.min(at, placed.length - 1)];

  const find = (clientX: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const x = clientX - box.left;
    const i = placed.findIndex((p) => x < p.x + p.w);
    setAt(i < 0 ? placed.length - 1 : i);
  };

  return (
    <div className="queue">
      <h3>{name}</h3>
      <div
        ref={ref}
        className="chart"
        tabIndex={0}
        role="group"
        aria-label={`${name}: ${all.length} purchases, oldest first. Use the arrow keys to read them.`}
        onPointerMove={(e) => find(e.clientX)}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (!step) return;
          e.preventDefault();
          setAt((i) => Math.max(0, Math.min(placed.length - 1, (i ?? -1) + step)));
        }}
      >
        <svg height={HEIGHT} aria-hidden>
          {placed.map((p, i) => {
            const filled = Math.max(0, Math.min(1, p.gain / p.worth)) * HEIGHT;
            const w = Math.max(0.5, p.w - space);
            return (
              <g key={i} fill={colour(p.when)} opacity={!seen || seen === p ? 1 : 0.55}>
                <rect x={p.x} width={w} height={HEIGHT} opacity="0.22" rx={w > 8 ? 3 : 0} />
                <rect x={p.x} width={w} y={HEIGHT - filled} height={filled} rx={w > 8 ? 3 : 0} />
              </g>
            );
          })}
        </svg>
        {seen && (
          <Tip x={seen.x} clear={0} width={width} style={{ bottom: HEIGHT + 8 }}>
            <div className="dim">Bought {say(seen.bought)}</div>
            <div><strong>{rupees(seen.worth)}</strong> <span className="dim">of which {rupees(Math.max(0, seen.gain))} is gain</span></div>
            <div className="tip-row"><i style={{ background: colour(seen.when) }} />{plan(seen.when)}</div>
          </Tip>
        )}
      </div>
      <div className="queue-ends dim small" aria-hidden><span>Oldest, goes first</span><span>Newest</span></div>
      <TableView
        head={["Bought", "Units", "Worth now", "Gain", "Plan"]}
        rows={all.map((p) => [say(p.bought), units(p.units), `₹${count(p.worth)}`, `₹${count(p.gain)}`, plan(p.when)])}
      />
    </div>
  );
}
