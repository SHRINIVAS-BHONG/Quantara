import { useParams } from "react-router";
import { useApi, type Forecaster as Detail } from "../api";
import { domainOf, LineChart, TableView, Whisker, WhiskerAxis } from "../charts";
import { cents, chance, compact, count, day, percent } from "../format";
import { Load, Stats, VerdictMark } from "../ui";

function explain(f: Detail): string {
  const real = chance(f.prob_positive);
  if (f.verdict === "skilled")
    return `Beats the market price by more than luck explains, even after allowing for how many people we tested. Estimated chance the edge is real: ${real}.`;
  if (f.verdict === "losing")
    return "Does worse than the market price by more than bad luck explains. Taking the other side has been the better bet.";
  return f.raw_edge > 0
    ? `Ahead of the market so far, but a lucky run could look like this. Estimated chance the edge is real: ${real}.`
    : "No sign of an edge over the market price so far.";
}

export function Forecaster() {
  const { username = "" } = useParams();
  const state = useApi<Detail>(`/api/forecasters/${encodeURIComponent(username)}`);
  return (
    <Load state={state}>
      {(f) => {
        const domains = f.domains
          .filter((d) => d.margin !== null && d.n_markets >= 5)
          .map((d) => ({ ...d, interval: { value: d.edge, low: d.edge - d.margin!, high: d.edge + d.margin! } }));
        const scale = domainOf(domains.map((d) => d.interval));
        return (
          <>
            <header>
              <h1>{f.name}</h1>
              <p className="lede"><VerdictMark verdict={f.verdict} /> · {explain(f)}</p>
            </header>
            <Stats
              items={[
                ["Estimated edge per share", cents(f.edge)],
                ["Before shrinking for luck", cents(f.raw_edge)],
                ["Skill rank", count(f.skill_rank)],
                ["Profit rank", count(f.profit_rank)],
                ["Markets", count(f.n_markets)],
                ["Profit (mana)", compact(f.profit)],
                ["Win rate", percent(f.win_rate)],
              ]}
            />
            <div className="two">
              <section className="panel">
                <h2>Edge as evidence built up</h2>
                <p>Average edge over all markets resolved so far. Early months swing on few results.</p>
                <LineChart
                  title="Average edge to date by month"
                  labels={f.timeline.map((t) => t.month)}
                  series={[{ name: "Average edge to date", color: "var(--series-1)", values: f.timeline.map((t) => t.edge_to_date) }]}
                  format={(v) => cents(v, 0)}
                />
                <TableView head={["Month", "Markets", "Edge to date"]} rows={f.timeline.map((t) => [t.month, t.n_markets, cents(t.edge_to_date)])} />
              </section>
              <section className="panel">
                <h2>Edge by subject</h2>
                <p>Unshrunk averages with 95% ranges, for subjects with at least 5 markets.</p>
                {domains.length ? (
                  <table>
                    <thead><tr><th>Subject</th><th><WhiskerAxis domain={scale} /></th><th className="num">Markets</th></tr></thead>
                    <tbody>
                      {domains.map((d) => (
                        <tr key={d.domain}>
                          <td>{d.domain}</td>
                          <td className="whisker"><Whisker interval={d.interval} domain={scale} label={d.domain} /></td>
                          <td className="num">{d.n_markets}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="dim">Not enough markets in any one subject.</p>}
              </section>
            </div>
            <section className="panel">
              <h2 style={{ marginBottom: 14 }}>Latest resolved markets</h2>
              <div className="scroll">
                <table>
                  <thead><tr><th>Question</th><th>Answer</th><th className="num">Resolved</th><th className="num">Edge</th><th className="num">Profit</th></tr></thead>
                  <tbody>
                    {f.results.map((r) => (
                      <tr key={r.market_id}>
                        <td><a href={r.url} target="_blank" rel="noreferrer">{r.question}</a></td>
                        <td>{r.resolution === "YES" ? "Yes" : "No"}</td>
                        <td className="num">{day(r.resolved_at)}</td>
                        <td className="num">{cents(r.edge)}</td>
                        <td className="num">{compact(r.pnl)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        );
      }}
    </Load>
  );
}
