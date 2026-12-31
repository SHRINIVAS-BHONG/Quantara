import { Link, useParams, useSearchParams } from "react-router";
import { useApi, type Consensus, type Market as Detail, type Signal } from "../api";
import { cents, compact, count, day, percent } from "../format";
import { Load, Stats, VerdictMark } from "../ui";

const SUBJECTS = ["AI & tech", "Politics", "World", "Sports", "Economics", "Science", "Culture", "Other"];

/** States, from the backtest itself, whether these adjusted numbers deserve any trust. */
export function Reliability() {
  const { data } = useApi<Consensus>("/api/consensus");
  if (!data) return null;
  const { low, high } = data.gain_vs_market;
  const verdict =
    low > 0
      ? "In our backtest the adjusted probability was more accurate than the market price."
      : high < 0
        ? "In our backtest the adjusted probability was less accurate than the market price. Trust the market."
        : "In our backtest the adjusted probability was not reliably better than the market price. Treat the gap as a reason to look closer, not as a forecast.";
  return <p className="notice">{verdict} <Link to="/evidence">See the evidence</Link></p>;
}

export function Markets() {
  const [params, setParams] = useSearchParams();
  const state = useApi<Signal[]>(`/api/markets?${params}`);
  const set = (key: string, value: string) =>
    setParams((old) => {
      const next = new URLSearchParams(old);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  return (
    <div className="stack">
      <header>
        <h1>Where proven forecasters disagree with the price</h1>
        <p className="lede">
          Open markets, ordered by how far skilled people's positions move our estimate away from the
          recalibrated market price.
        </p>
      </header>
      <Reliability />
      <div className="filters" role="search">
        <label>
          Subject
          <select value={params.get("domain") ?? ""} onChange={(e) => set("domain", e.target.value)}>
            <option value="">All</option>
            {SUBJECTS.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label>
          Question contains
          <input type="search" value={params.get("search") ?? ""} onChange={(e) => set("search", e.target.value)} />
        </label>
      </div>
      <Load state={state}>
        {(rows) => rows.length ? (
          <section className="panel scroll">
            <table>
              <thead><tr><th>Question</th><th className="num">Market</th><th className="num">Adjusted</th><th className="num">Skill effect</th><th className="num">Scored holders</th><th className="num">Closes</th></tr></thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.market_id}>
                    <td><Link to={`/markets/${m.market_id}`}>{m.question}</Link></td>
                    <td className="num">{percent(m.probability)}</td>
                    <td className="num">{percent(m.adjusted)}</td>
                    <td className="num">{m.shift > 0 ? "+" : "−"}{Math.abs(m.shift * 100).toFixed(1)} pts</td>
                    <td className="num">{count(m.n_scored)}</td>
                    <td className="num">{m.close_at ? day(m.close_at) : "Not set"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : <p className="notice">No open markets match. Try another subject or word.</p>}
      </Load>
    </div>
  );
}

export function Market() {
  const { id = "" } = useParams();
  const state = useApi<Detail>(`/api/markets/${encodeURIComponent(id)}`);
  return (
    <Load state={state}>
      {(m) => (
        <>
          <header>
            <h1>{m.question}</h1>
            <p className="lede">{m.domain} · <a href={m.url} target="_blank" rel="noreferrer">Open on Manifold</a></p>
          </header>
          <Stats items={[["Market price", percent(m.probability)], ["Adjusted estimate", percent(m.adjusted)], ["Scored holders", count(m.n_scored)], ["Traders", count(m.unique_bettors)]]} />
          <Reliability />
          <div className="two">
            {(["YES", "NO"] as const).map((side) => {
              const holders = m.holders.filter((h) => h.side === side);
              return (
                <section className="panel" key={side}>
                  <h2 style={{ marginBottom: 14 }}>Holding {side === "YES" ? "Yes" : "No"}</h2>
                  {holders.length ? (
                    <div className="scroll">
                      <table>
                        <thead><tr><th>Forecaster</th><th>Verdict</th><th className="num">Edge</th><th className="num">Shares</th></tr></thead>
                        <tbody>
                          {holders.map((h) => (
                            <tr key={h.username}>
                              <td><Link to={`/forecasters/${encodeURIComponent(h.username)}`}>{h.name}</Link></td>
                              <td><VerdictMark verdict={h.verdict} /></td>
                              <td className="num">{cents(h.edge)}</td>
                              <td className="num">{compact(Math.abs(h.yes_shares))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : <p className="dim">No scored forecaster is on this side.</p>}
                </section>
              );
            })}
          </div>
        </>
      )}
    </Load>
  );
}
