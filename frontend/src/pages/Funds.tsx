import { Link, useSearchParams } from "react-router";
import { useApi, type FundPage, type Summary } from "../api";
import { domainOf, Whisker, WhiskerAxis } from "../charts";
import { count, month, percent } from "../format";
import { Hero, Load, VerdictMark } from "../ui";

const SIZE = 25;
const CATEGORIES = [
  "Large cap", "Large & mid cap", "Mid cap", "Small cap", "Flexi cap", "Multi cap", "ELSS tax saver",
  "Focused", "Value & contra", "Dividend yield", "Sector & theme",
];

export function Funds() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(0, Number(params.get("page")) || 0);
  const query = new URLSearchParams({ limit: String(SIZE), offset: String(page * SIZE) });
  for (const key of ["search", "category", "status", "sort"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const list = useApi<FundPage>(`/api/funds?${query}`);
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
    <>
      <Hero field="plain">
      <Load state={summary}>
        {({ plans, n_funds, n_closed }) => (
          <div>
            <h1>
              {plans.regular.ahead === 0 ? "None" : count(plans.regular.ahead)} of {count(plans.regular.judged)} Regular
              plans can be shown to beat a mix of index funds
            </h1>
            <p className="lede">
              With no commission taken out, {count(plans.direct.ahead)} of {count(plans.direct.judged)} Direct plans can.
              Each fund is compared with the mix of index funds that behaves most like it. All {count(n_funds)} equity
              funds since 2006 are here, including {count(n_closed)} that have closed.{" "}
              <Link to="/evidence">How far to trust these counts</Link>
            </p>
          </div>
        )}
      </Load>
      </Hero>
      <div className="shell stack">
      <div className="filters" role="search">
        <label>
          Name
          <input type="search" value={params.get("search") ?? ""} onChange={(e) => set("search", e.target.value)} />
        </label>
        <label>
          Category
          <select value={params.get("category") ?? ""} onChange={(e) => set("category", e.target.value)}>
            <option value="">All</option>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label>
          Show
          <select value={params.get("status") ?? "open"} onChange={(e) => set("status", e.target.value)}>
            <option value="open">Open funds</option>
            <option value="closed">Closed funds</option>
            <option value="all">All funds</option>
          </select>
        </label>
        <label>
          Sort by
          <select value={params.get("sort") ?? "name"} onChange={(e) => set("sort", e.target.value)}>
            <option value="name">Name</option>
            <option value="commission">Highest commission</option>
            <option value="evidence">Strongest evidence of skill</option>
          </select>
        </label>
      </div>
      <Load state={list}>
        {({ items, total }) => {
          if (!items.length) return <p className="notice">No fund matches. Try fewer words or another category.</p>;
          const span = (f: (typeof items)[number]) =>
            f.direct_edge == null || f.direct_low == null || f.direct_high == null
              ? null
              : { value: f.direct_edge, low: f.direct_low, high: f.direct_high };
          const domain = domainOf(items.map(span).filter((s) => s !== null));
          return (
            <section>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Fund</th>
                      <th>Category</th>
                      <th className="num">Commission a year</th>
                      <th>Direct plan's edge a year, with 95% range<WhiskerAxis domain={domain} /></th>
                      <th>Direct plan's record</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((f) => {
                      const interval = span(f);
                      return (
                        <tr key={f.fund_id}>
                          <td>
                            <Link to={`/funds/${f.fund_id}`}>{f.name}</Link>
                            {!f.alive && <span className="dim small"> closed {month(f.last_month)}</span>}
                          </td>
                          <td className="dim">{f.category}</td>
                          <td className="num">{f.commission == null ? <span className="dim">Unknown</span> : percent(f.commission, 2)}</td>
                          <td className="whisker">
                            {interval && <Whisker interval={interval} domain={domain} label={f.name} conclusive={f.direct_verdict !== "unproven"} />}
                          </td>
                          <td>{f.direct_verdict ? <VerdictMark verdict={f.direct_verdict} /> : <span className="dim">Not judged</span>}</td>
                        </tr>
                      );
                    })}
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
      <p className="dim small">
        "Not judged" means under three years of history, no usable Direct plan, or a single-sector fund, which no
        broad index mix can fairly stand in for.
      </p>
      </div>
    </>
  );
}
