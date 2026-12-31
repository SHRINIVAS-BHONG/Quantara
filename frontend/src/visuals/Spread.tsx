import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import type { PlannedFund } from "../api";
import { Tip, useWidth } from "../charts";
import { percent } from "../format";

const [LEFT, RIGHT, FOOT] = [8, 8, 30];

/** Every open fund as one dot, placed by what its Regular plan costs. */
export function Spread({ funds, typical }: { funds: PlannedFund[]; typical: number }) {
  const go = useNavigate();
  const { ref, width } = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const known = useMemo(() => funds.filter((f) => f.commission != null).sort((a, b) => a.commission! - b.commission!), [funds]);
  const high = Math.ceil((known.at(-1)?.commission ?? 0.02) * 400) / 400;
  const inner = width - LEFT - RIGHT;
  const bin = inner < 560 ? 0.001 : 0.0005;
  const slot = (bin / high) * inner;
  const stacks = new Map<number, number>();
  const spots = known.map((f) => {
    const column = Math.floor(f.commission! / bin);
    const row = stacks.get(column) ?? 0;
    stacks.set(column, row + 1);
    return { column, row };
  });
  const tallest = Math.max(1, ...stacks.values());
  const pitch = Math.min(slot, 13, 300 / tallest);
  const height = Math.max(120, tallest * pitch + 34) + FOOT;
  const floor = height - FOOT;
  const x = (v: number) => LEFT + (v / high) * inner;
  const placed = spots.map((s) => ({ x: x((s.column + 0.5) * bin), y: floor - (s.row + 0.5) * pitch - 2 }));
  const seen = at === null ? null : placed[at]!;

  const find = (clientX: number, clientY: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return null;
    const [px, py] = [clientX - box.left, clientY - box.top];
    let [best, near] = [-1, 24 ** 2];
    placed.forEach((p, i) => {
      const d = (p.x - px) ** 2 + (p.y - py) ** 2;
      if (d < near) [best, near] = [i, d];
    });
    return best < 0 ? null : best;
  };

  return (
    <div
      ref={ref}
      className="chart spread"
      role="img"
      aria-label={`${known.length} funds by the yearly commission of their Regular plan, from ${percent(known[0]?.commission ?? 0, 2)} to ${percent(known.at(-1)?.commission ?? 0, 2)}. None is at or below zero.`}
      style={{ cursor: at === null ? undefined : "pointer" }}
      onPointerMove={(e) => setAt(find(e.clientX, e.clientY))}
      onPointerLeave={() => setAt(null)}
      onClick={(e) => {
        const i = find(e.clientX, e.clientY);
        if (i !== null) void go(`/funds/${known[i]!.fund_id}`);
      }}
    >
      <svg height={height} aria-hidden>
        <line x1={LEFT} x2={width - RIGHT} y1={floor} y2={floor} stroke="var(--axis)" />
        <line x1={LEFT} x2={LEFT} y1={16} y2={floor} stroke="var(--direct)" strokeWidth="3" />
        <text x={LEFT + 10} y={26} className="end">Direct plan: no commission</text>
        <line x1={x(typical)} x2={x(typical)} y1={16} y2={floor} stroke="var(--ink-2)" strokeWidth="1.5" strokeDasharray="6 4" />
        <text x={x(typical) + 8} y={26}>Typical {percent(typical, 2)}</text>
        {Array.from({ length: Math.floor(high / 0.005) + 1 }, (_, i) => i * 0.005).map((t) => (
          <text key={t} x={x(t)} y={height - 8} textAnchor={t === 0 ? "start" : x(t) > width - 20 ? "end" : "middle"}>{percent(t, 1)}</text>
        ))}
        {placed.map((p, i) => <circle key={known[i]!.fund_id} cx={p.x} cy={p.y} r={Math.max(1.4, pitch / 2 - 1)} fill="var(--regular)" opacity={at === null || at === i ? 1 : 0.45} />)}
      </svg>
      {seen && at !== null && (
        <Tip x={seen.x} width={width} style={{ top: Math.max(0, seen.y - 62) }}>
          <strong>{percent(known[at]!.commission!, 2)} a year</strong>
          <div className="dim">{known[at]!.name}</div>
        </Tip>
      )}
    </div>
  );
}
