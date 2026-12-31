import { Link, useSearchParams } from "react-router";
import { useApi, type Page, type Summary } from "../api";
import { domainOf, Whisker, WhiskerAxis } from "../charts";
import { compact, count, percent } from "../format";
import { Load, VerdictMark } from "../ui";

const SIZE = 25;

export function Forecasters() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get("page") ?? 0);
  const query = new URLSearchParams({ limit: String(SIZE), offset: String(page * SIZE) });
  for (const key of ["sort", "verdict", "search"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const list = useApi<Page>(`/api/forecasters?${query}`);
  const summary = useApi<Summary>("/api/summary");

  const set = (key: string, value: string) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        if (value) next.set(key, value);
        else next.delete(key);
        if (key !== "page") next.delete("page");
        return next;
      },
      { replace: key === "search" },
    );

  return (
    <div className="stack">
      <Load state={summary}>
        {(s) => (
          <header>
            <h1>
              {count(s.n_skilled)} of {count(s.n_forecasters)} forecasters have an edge we can tell from luck
            </h1>
            <p className="lede">
              Profit leaderboards reward big bets and good fortune. This one ranks people by how much better
              their bets were than the market price, and shows how sure we can be. Of the top{" "}
              {count(s.top_decile_size)} by profit, {percent(s.top_decile_overlap / s.top_decile_size)} are
              also in the top {count(s.top_decile_size)} by skill.
            </p>
          </header>
        )}
      </Load>
      <div className="filters" role="search">
        <label>
          Rank by
          <select value={params.get("sort") ?? "skill"} onChange={(e) => set("sort", e.target.value)}>
            <option value="skill">Skill</option>
            <option value="profit">Profit</option>
            <option value="roi">Return on stake</option>
            <option value="win_rate">Win rate</option>
            <option value="markets">Markets</option>
          </select>
        </label>
        <label>
          Verdict
          <select value={params.get("verdict") ?? ""} onChange={(e) => set("verdict", e.target.value)}>
            <option value="">All</option>
            <option value="skilled">Skilled</option>
            <option value="unproven">Unproven</option>
            <option value="losing">Losing</option>
          </select>
        </label>
        <label>
          Name
          <input type="search" value={params.get("search") ?? ""} onChange={(e) => set("search", e.target.value)} />
        </label>
      </div>
      <Load state={list}>
        {({ items, total }) => {
          if (!items.length) return <p className="notice">Nobody matches. Try another name or verdict.</p>;
          const intervals = items.map((f) => ({ value: f.edge, low: f.edge_low, high: f.edge_high }));
          const domain = domainOf(intervals);
          return (
            <section className="panel">
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th className="num">Skill rank</th>
                      <th>Forecaster</th>
                      <th>Edge per share, with 95% range<WhiskerAxis domain={domain} /></th>
                      <th>Verdict</th>
                      <th className="num">Markets</th>
                      <th className="num">Profit</th>
                      <th className="num">Profit rank</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((f, i) => (
                      <tr key={f.username}>
                        <td className="num">{count(f.skill_rank)}</td>
                        <td>
                          <Link to={`/forecasters/${encodeURIComponent(f.username)}`}>{f.name}</Link>
                          {f.api_share > 0.5 && <span className="dim small"> bot</span>}
                        </td>
                        <td className="whisker"><Whisker interval={intervals[i]!} domain={domain} label={f.name} conclusive={f.verdict !== "unproven"} /></td>
                        <td><VerdictMark verdict={f.verdict} /></td>
                        <td className="num">{count(f.n_markets)}</td>
                        <td className="num">{compact(f.profit)}</td>
                        <td className="num">{count(f.profit_rank)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="pager">
                <button disabled={page === 0} onClick={() => set("page", String(page - 1))}>Previous</button>
                <button disabled={(page + 1) * SIZE >= total} onClick={() => set("page", String(page + 1))}>Next</button>
                <span className="dim small">
                  {count(page * SIZE + 1)} to {count(Math.min(total, (page + 1) * SIZE))} of {count(total)}
                </span>
              </div>
            </section>
          );
        }}
      </Load>
    </div>
  );
}
