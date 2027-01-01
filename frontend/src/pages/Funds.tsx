import { Link, useSearchParams } from "react-router";
import { useApi, type FundPage, type Summary } from "../api";
import { domainOf, Whisker, WhiskerAxis } from "../charts";
import { count, month, percent } from "../format";
import { NextStep, useTitle } from "../guide";
import { Hero, Load, VerdictMark } from "../ui";

const SIZE = 25;
const CATEGORIES = [
  "Large cap", "Large & mid cap", "Mid cap", "Small cap", "Flexi cap", "Multi cap", "ELSS tax saver",
  "Focused", "Value & contra", "Dividend yield", "Sector & theme",
];

export function Funds() {
  useTitle("Look up a fund");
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
        <h1>Look up a fund</h1>
        <p className="lede">
          See what its Regular plan costs, and whether its manager has done better than index funds.
          {summary.data && ` All ${count(summary.data.n_funds)} Indian equity funds since 2006 are here, including ${count(summary.data.n_closed)} that have closed.`}
        </p>
      </Hero>
      <div className="shell stack">
      <div className="filters" role="search">
        <label>
          Fund name
          <input type="search" placeholder="Such as HDFC Flexi Cap" value={params.get("search") ?? ""} onChange={(e) => set("search", e.target.value)} />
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
            <option value="evidence">Best record</option>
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
                <table className="cards">
                  <thead>
                    <tr>
                      <th>Fund</th>
                      <th>Category</th>
                      <th className="num">Commission a year</th>
                      <th>Return a year above index funds<WhiskerAxis domain={domain} /></th>
                      <th>Manager's record</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((f) => {
                      const interval = span(f);
                      return (
                        <tr key={f.fund_id}>
                          <td className="name">
                            <Link to={`/funds/${f.fund_id}`}>{f.name}</Link>
                            {!f.alive && <span className="dim small"> closed {month(f.last_month)}</span>}
                          </td>
                          <td className="dim" data-label="Category">{f.category}</td>
                          <td className="num" data-label="Commission a year">{f.commission == null ? <span className="dim">Unknown</span> : percent(f.commission, 2)}</td>
                          <td className="whisker">
                            {interval && <Whisker interval={interval} domain={domain} label={f.name} conclusive={f.direct_verdict !== "unproven"} />}
                          </td>
                          <td data-label="Manager's record">{f.direct_verdict ? <VerdictMark verdict={f.direct_verdict} /> : <span className="dim">Not judged</span>}</td>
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
      <section>
        <h2>How to read the record</h2>
        <p className="sub">Each fund is compared with the mix of index funds that behaves most like it, using its Direct plan. The line is the likely range and the dot is the best estimate.</p>
        <dl className="meanings">
          <div><dt><VerdictMark verdict="ahead" /></dt><dd>It did better than index funds by more than luck explains.</dd></div>
          <div><dt><VerdictMark verdict="unproven" /></dt><dd>Its results are close enough to index funds that luck could explain the difference. Most funds are here.</dd></div>
          <div><dt><VerdictMark verdict="behind" /></dt><dd>It did worse than index funds by more than luck explains.</dd></div>
          <div><dt>Not judged</dt><dd>It has under three years of history, no usable Direct plan, or holds a single sector, which index funds cannot fairly stand in for.</dd></div>
        </dl>
      </section>
      <NextStep title="Own one of these in a Regular plan?" to="/estimate" action="Check my cost" or={{ to: "/evidence?part=skill", action: "How managers were tested" }}>
        Add it with a rough amount to see what the commission takes over the years.
      </NextStep>
      </div>
    </>
  );
}
