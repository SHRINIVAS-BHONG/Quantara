import { useApi, type Backtest, type Consensus, type Interval, type Summary } from "../api";
import { Calibration, domainOf, LineChart, TableView, Whisker, WhiskerAxis } from "../charts";
import { cents, count, day, percent } from "../format";
import { Load } from "../ui";

const NAMES: Record<string, string> = {
  skill: "Skill (Quantara)", profit: "Profit", roi: "Return on stake", win_rate: "Win rate",
  volume: "Amount staked", everyone: "Everyone eligible",
};

export function headline(b: Backtest): string {
  const skill = b.strategies.find((s) => s.strategy === "skill")!;
  const versus = skill.minus_profit!;
  if (skill.edge.low > 0 && versus.low > 0) return "Ranking by skill finds people who keep winning, and beats ranking by profit";
  if (skill.edge.low > 0) return "Ranking by skill finds people who keep winning, though not provably better than ranking by profit";
  return "Ranking by skill has not reliably found people who keep winning";
}

const points = (i: Interval) =>
  `${(i.value * 1000).toFixed(2)} (95% range ${(i.low * 1000).toFixed(2)} to ${(i.high * 1000).toFixed(2)})`;

export function consensusVerdict(c: Consensus): string {
  const { gain_vs_recalibrated: skill, gain_vs_market: market } = c;
  if (skill.low > 0 && market.low > 0) return "Yes. Adding skilled people's positions made forecasts more accurate than the market price, and more accurate than recalibrating that price alone.";
  if (skill.low > 0) return "Partly. Skilled people's positions improve on a recalibrated price, but the result is not reliably better than the raw market price.";
  if (skill.high < 0) return "No. Adding skilled people's positions made forecasts worse.";
  return "Not proven. Any gain from adding skilled people's positions is too small to tell from chance.";
}

export function Evidence() {
  const backtest = useApi<Backtest>("/api/backtest");
  const consensus = useApi<Consensus>("/api/consensus");
  const summary = useApi<Summary>("/api/summary");
  return (
    <div className="stack">
      <Load state={backtest}>
        {(b) => {
          const rows = [...b.strategies.map((s) => ({ name: s.strategy, edge: s.edge, picks: s.n_picks })), { name: "everyone", edge: b.everyone, picks: null }];
          const domain = domainOf(rows.map((r) => r.edge));
          const folds = (key: "skill" | "profit" | "everyone") => b.fold_edges.map((f) => f[key] ?? null);
          return (
            <>
              <header>
                <h1>{headline(b)}</h1>
                <p className="lede">
                  We ranked people using only what was known on a given date, took the top{" "}
                  {percent(b.top_fraction)}, then scored the bets they placed afterwards. We repeated this at{" "}
                  {b.fold_edges.length} dates.
                </p>
              </header>
              <section className="panel">
                <h2>Edge on later bets, by how people were picked</h2>
                <p>Cents gained per share against the price paid. Ranges resample whole markets, because people who bet on the same market win or lose together.</p>
                <div className="scroll">
                  <table>
                    <thead><tr><th>Picked by</th><th><WhiskerAxis domain={domain} /></th><th className="num">Edge</th><th className="num">Positions</th></tr></thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.name}>
                          <td>{NAMES[r.name]}</td>
                          <td className="whisker"><Whisker interval={r.edge} domain={domain} label={NAMES[r.name] ?? r.name} /></td>
                          <td className="num">{cents(r.edge.value)}</td>
                          <td className="num">{r.picks === null ? "" : count(r.picks)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <section className="panel">
                <h2>Is it consistent over time?</h2>
                <p>Average edge in the 60 days after each date.</p>
                <LineChart
                  title="Edge after each cutoff"
                  labels={b.fold_edges.map((f) => f.cutoff)}
                  format={(v) => cents(v, 0)}
                  series={[
                    { name: "Top by skill", color: "var(--series-1)", values: folds("skill") },
                    { name: "Top by profit", color: "var(--series-2)", values: folds("profit") },
                    { name: "Everyone", color: "var(--muted-mark)", values: folds("everyone") },
                  ]}
                />
                <TableView
                  head={["Cutoff", "Skill", "Profit", "Everyone"]}
                  rows={b.fold_edges.map((f) => [f.cutoff, ...[f.skill, f.profit, f.everyone].map((v) => (v == null ? "no data" : cents(v)))])}
                />
              </section>
            </>
          );
        }}
      </Load>
      <Load state={consensus}>
        {(c) => (
          <div className="two">
            <section className="panel">
              <h2>Can skilled people improve on the market price?</h2>
              <p>{consensusVerdict(c)}</p>
              <table>
                <thead><tr><th>Forecast</th><th className="num">Brier score, lower is better</th></tr></thead>
                <tbody>
                  <tr><td>Market price</td><td className="num">{c.brier.market?.toFixed(4)}</td></tr>
                  <tr><td>Recalibrated price</td><td className="num">{c.brier.recalibrated?.toFixed(4)}</td></tr>
                  <tr><td>Recalibrated price plus skill</td><td className="num">{c.brier.skill?.toFixed(4)}</td></tr>
                </tbody>
              </table>
              <p className="dim small" style={{ marginTop: 14 }}>
                Improvement in thousandths of a Brier point: {points(c.gain_vs_market)} over the market, and{" "}
                {points(c.gain_vs_recalibrated)} over recalibration alone. {count(c.n_predictions)} forecasts on{" "}
                {count(c.n_markets)} markets.
              </p>
            </section>
            <section className="panel">
              <h2>Do market prices mean what they say?</h2>
              <p>On the dashed line, events priced at 70% happen 70% of the time.</p>
              <Calibration bins={c.calibration} />
              <TableView head={["Price", "Happened", "Forecasts"]} rows={c.calibration.map((b) => [percent(b.price), percent(b.observed), count(b.n)])} />
            </section>
          </div>
        )}
      </Load>
      <Load state={summary}>
        {(s) => (
          <section className="panel">
            <h2>How we guard against fooling ourselves</h2>
            <ul className="plain" style={{ marginTop: 12 }}>
              <li>
                <strong>Placebo test.</strong> We erased skill from the real data by randomly flipping results,
                then ran the same method. It called {s.placebo_mean.toFixed(1)} people skilled on average, and{" "}
                {s.placebo_max} at most, against {count(s.n_skilled)} in the real data.
              </li>
              <li>
                <strong>No credit for insiders or speed.</strong> We drop bets by a market's creator, who usually
                decides the outcome, and bets in the last {s.min_lead_hours} hours.
              </li>
              <li>
                <strong>Many people, one bar.</strong> Testing {count(s.n_forecasters)} people will throw up lucky
                ones. We hold the expected share of false "skilled" verdicts to 5%.
              </li>
              <li>
                <strong>What this cannot show.</strong> Manifold uses play money, and we cover markets with a real
                crowd only: {count(s.n_bets)} scored bets on {count(s.n_markets)} markets that resolved from{" "}
                {day(s.history_start)} to {day(s.history_end)}. Results may not carry over to real-money markets.
              </li>
            </ul>
          </section>
        )}
      </Load>
    </div>
  );
}
