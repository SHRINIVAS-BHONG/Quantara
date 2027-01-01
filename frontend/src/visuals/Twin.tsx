import { useState } from "react";
import { useNavigate } from "react-router";
import { useApi, type FundDetail } from "../api";
import { LineChart } from "../charts";
import { month, percent, rupees, rupeesRound } from "../format";
import { FundFinder } from "../FundFinder";
import { addHolding } from "../project";
import { Problem, Running } from "../ui";

const INVESTED = 1_000_000;
/** Large, well-known funds, by their AMFI code. */
const KNOWN: [id: number, name: string][] = [
  [105758, "HDFC Mid Cap"],
  [125494, "SBI Small Cap"],
  [112277, "Axis Large Cap"],
  [107578, "Mirae Large Cap"],
];

/** The same money in both plans of one real fund, from official prices. */
export function Twin() {
  const [id, setId] = useState(KNOWN[0]![0]);
  const [at, setAt] = useState<number | null>(null);
  const go = useNavigate();
  const fund = useApi<FundDetail>(`/api/funds/${id}`);
  const both = (fund.data?.growth ?? []).flatMap((g) => (g.direct != null && g.regular != null ? [{ month: g.month, direct: g.direct, regular: g.regular }] : []));
  const [first] = both;
  const worth = (g: (typeof both)[number], plan: "direct" | "regular") => (g[plan] / first![plan]) * INVESTED;
  const now = both[Math.min(at ?? both.length - 1, both.length - 1)];
  const lost = now ? worth(now, "direct") - worth(now, "regular") : 0;

  return (
    <section className="card twin" aria-label="The same money in both plans of one fund">
      <div className="twin-pick">
        <div className="chips" role="group" aria-label="Fund to compare">
          {KNOWN.map(([known, name]) => (
            <button key={known} aria-pressed={known === id} onClick={() => setId(known)}>{name}</button>
          ))}
        </div>
        <FundFinder label="Compare your own fund" placeholder="Or type the name of your fund" onPick={(f) => setId(f.fund_id)} />
      </div>
      {fund.error ? (
        <Problem>{fund.error}</Problem>
      ) : !fund.data ? (
        <p className="dim twin-wait">Loading real prices…</p>
      ) : !first || !now || both.length < 13 ? (
        <p className="notice twin-wait">{fund.data.name} does not have both plans with a year of shared history. Try another fund.</p>
      ) : (
        <div className={fund.loading ? "busy" : undefined}>
          <h2 className="small">{rupeesRound(INVESTED)} put into {fund.data.name} in {month(first.month)}</h2>
          <p className="lost"><strong><Running value={lost}>{rupees}</Running></strong> lost to commission by {month(now.month)}{lost > INVESTED && ", more than was put in"}</p>
          <dl className="readout">
            <div><dt><i className="dot direct" />Direct plan</dt><dd>{rupees(worth(now, "direct"))}</dd></div>
            <div><dt><i className="dot regular" />Regular plan</dt><dd>{rupees(worth(now, "regular"))}</dd></div>
          </dl>
          <LineChart
            key={id}
            title={`${fund.data.name}: Direct and Regular plan`}
            height={250}
            gap
            labels={both.map((g) => g.month.slice(0, 4))}
            format={rupeesRound}
            onRead={setAt}
            series={[
              { name: "Direct plan", color: "var(--direct)", values: both.map((g) => worth(g, "direct")) },
              { name: "Regular plan", color: "var(--regular)", values: both.map((g) => worth(g, "regular")) },
            ]}
          />
          <p className="dim small">
            Same shares, same manager{fund.data.commission != null && `. The gap was only ${percent(fund.data.commission, 2)} a year lately, but it compounds`}. Official month-end prices from AMFI.
          </p>
          <button className="mine" onClick={() => { addHolding(id); void go("/estimate"); }}>Try this fund with my own amounts</button>
        </div>
      )}
    </section>
  );
}
