import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useApi, type PlannedFund, type Evidence as Report, type Interval, type Summary } from "../api";
import { domainOf, LineChart, TableView, Whisker, WhiskerAxis } from "../charts";
import { count, month, percent, signed } from "../format";
import { fundList } from "../offline";
import { Hero, Load, Stats } from "../ui";
import { Lit } from "../visuals/Lit";
import { Spread } from "../visuals/Spread";

type Backtest = Report["backtest"];
type Name = Backtest["strategies"][number]["strategy"];

const LABELS: Record<Name, string> = {
  return_3y: "Best return over 3 years",
  return_1y: "Best return last year",
  skill: "Strongest edge over index mix",
  steady: "Steadiest",
};
const ORDER: Name[] = ["return_3y", "skill", "return_1y", "steady"];

/** Says what the test found, whichever way it went. */
export function pickingVerdict(over: Interval): string {
  if (over.low > 0) return "Picking past winners has helped a little";
  if (over.high < 0) return "Picking past winners has hurt";
  return "Picking past winners has not reliably helped";
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** The average for the first and second half of the years, to show whether an effect is fading. */
export function halves(byYear: Backtest["by_year"], name: Name): [string, number][] {
  const middle = Math.floor(byYear.length / 2);
  return [byYear.slice(0, middle), byYear.slice(middle)]
    .filter((part) => part.length)
    .map((part) => [`${part[0]!.year} to ${part.at(-1)!.year}`, mean(part.map((y) => y[name]))]);
}

export function Evidence() {
  const summary = useApi<Summary>("/api/summary");
  const evidence = useApi<Report>("/api/evidence");
  const [funds, setFunds] = useState<PlannedFund[]>([]);
  useEffect(() => void fundList().then(setFunds, () => undefined), []);
  return (
    <>
      <Hero field="plain">
        <h1>The fee is certain. The skill is not.</h1>
        <p className="lede">Everything this site claims, how it was tested, and where it is weak. <Link to="/funds">See every fund</Link></p>
      </Hero>
      <div className="shell stack">
      <Load state={summary}>
        {(s) => (
          <section className="panel">
            <h2>Commission: every dot is a fund, and none is free</h2>
            <p>
              A fund's two plans hold the same shares, so the gap in their returns is the commission. Regular returned less
              than Direct in {count(s.commission.n_funds - s.commission.n_regular_cheaper)} of {count(s.commission.n_funds)} funds.
              Pick a dot to see its fund.
            </p>
            {funds.length > 0 && <Spread funds={funds} typical={s.commission.median} />}
            <Stats
              items={[
                ["Typical cost a year", percent(s.commission.median, 2)],
                ["Cheapest 5% of funds, up to", percent(s.commission.low, 2)],
                ["Dearest 5%, from", percent(s.commission.high, 2)],
              ]}
            />
          </section>
        )}
      </Load>
      <Load state={summary}>
        {(s) => (
          <section className="panel">
            <h2>Skill: tested against luck</h2>
            <p>
              We removed every manager's edge from the real returns and ran the same test {count(s.plans.direct.luck_runs)} times. That shows how
              many funds would look skilled if nobody were.
            </p>
            <div className="two">
              {(["direct", "regular"] as const).map((plan) => <Lit key={plan} plan={plan} total={s.plans[plan].judged} lit={s.plans[plan].ahead} />)}
            </div>
            <div className="scroll">
              <table>
                <thead>
                  <tr><th>Plan</th><th className="num">Funds judged</th><th className="num">Average edge a year, with 95% range</th><th className="num">Shown to beat their mix</th><th className="num">Expected from luck alone</th></tr>
                </thead>
                <tbody>
                  {(["direct", "regular"] as const).map((plan) => (
                    <tr key={plan}>
                      <td>{plan === "direct" ? "Direct" : "Regular"}</td>
                      <td className="num">{count(s.plans[plan].judged)}</td>
                      <td className="num">{signed(s.plans[plan].average_edge.value)} <span className="dim">({signed(s.plans[plan].average_edge.low)} to {signed(s.plans[plan].average_edge.high)})</span></td>
                      <td className="num">{count(s.plans[plan].ahead)}</td>
                      <td className="num">{s.plans[plan].ahead_by_luck.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </Load>
      <Load state={evidence}>
        {({ backtest: b, sensitivity, categories }) => {
          const results = ORDER.map((name) => b.strategies.find((s) => s.strategy === name)!);
          const domain = domainOf(results.map((r) => r.over_peers));
          const winners = results[0]!;
          const p = b.persistence;
          const direct = sensitivity.map((r) => r.direct_ahead);
          return (
            <>
              <section className="panel">
                <h2>How fragile the skill count is</h2>
                <p>
                  Changing one reasonable choice at a time moves the number of proven Direct plans between{" "}
                  {count(Math.min(...direct))} and {count(Math.max(...direct))}. Treat any single fund's verdict as a lead to
                  check, not a fact.
                </p>
                <div className="scroll">
                  <table>
                    <thead><tr><th>Setting</th><th className="num">Direct plans proven</th><th className="num">Regular plans proven</th></tr></thead>
                    <tbody>
                      {sensitivity.map((r) => (
                        <tr key={r.setting}>
                          <td>{r.setting}</td>
                          <td className="num">{count(r.direct_ahead)} of {count(r.direct_funds)}</td>
                          <td className="num">{count(r.regular_ahead)} of {count(r.regular_funds)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <section className="panel">
                <h2>{pickingVerdict(winners.over_peers)}</h2>
                <p>
                  Each January from {b.years[0]} to {b.years.at(-1)} we picked the top fifth of every category using only
                  what was known then, and held for a year. This is the result against the average fund in the same
                  category, across {count(b.n_funds)} funds, {count(b.n_closed)} of which later closed.
                </p>
                <div className="scroll"><table>
                  <tbody>
                    {results.map((r) => (
                      <tr key={r.strategy}>
                        <td>{LABELS[r.strategy]}</td>
                        <td className="whisker"><Whisker interval={r.over_peers} domain={domain} label={LABELS[r.strategy]} /></td>
                        <td className="num dim">ahead in {r.years_won} of {r.n_years} years</td>
                      </tr>
                    ))}
                    <tr><td /><td className="whisker"><WhiskerAxis domain={domain} /></td><td /></tr>
                  </tbody>
                </table></div>
                <p className="dim small" style={{ marginTop: 12 }}>
                  These are before the tax and exit load of switching every year.
                </p>
              </section>
              <section className="panel">
                <h2>3-year winners, year by year</h2>
                <p>
                  Against the average fund in their category:{" "}
                  {halves(b.by_year, "return_3y").map(([years, value]) => `${signed(value)} a year in ${years}`).join(", ")}.
                </p>
                <LineChart
                  title="Next-year return of 3-year winners against their category"
                  labels={b.by_year.map((y) => y.year)}
                  format={(v) => signed(v, 0)}
                  series={[{ name: "Best return over 3 years", color: "var(--direct)", values: b.by_year.map((y) => y.return_3y) }]}
                />
                <TableView
                  head={["Year", ...ORDER.map((n) => LABELS[n])]}
                  rows={b.by_year.map((y) => [y.year, ...ORDER.map((n) => signed(y[n]))])}
                />
              </section>
              <section className="panel">
                <h2>Do winners stay winners?</h2>
                <p>
                  We took {count(p.n)} funds that finished three years in the top quarter of their category and looked at the
                  next three years.
                </p>
                <Stats
                  items={[
                    ["Stayed in the top quarter", percent(p.top)],
                    ["Second quarter", percent(p.second)],
                    ["Third quarter", percent(p.third)],
                    ["Bottom quarter", percent(p.bottom)],
                    ["Closed or merged", percent(p.closed)],
                  ]}
                />
              </section>
              <section className="panel">
                <h2>By category</h2>
                <p>Open funds only. Edge is the average yearly return above the index mix.</p>
                <div className="scroll">
                  <table>
                    <thead><tr><th>Category</th><th className="num">Funds</th><th className="num">Typical commission</th><th className="num">Direct edge</th><th className="num">Regular edge</th></tr></thead>
                    <tbody>
                      {categories.map((c) => (
                        <tr key={c.category}>
                          <td>{c.category}</td>
                          <td className="num">{count(c.n_funds)}</td>
                          <td className="num">{c.commission == null ? "" : percent(c.commission, 2)}</td>
                          <td className="num">{c.direct_edge == null ? <span className="dim">Not judged</span> : signed(c.direct_edge)}</td>
                          <td className="num">{c.regular_edge == null ? <span className="dim">Not judged</span> : signed(c.regular_edge)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <Load state={summary}>
                {(s) => (
                  <section className="panel">
                    <h2>The data, and what was left out</h2>
                    <ul className="plain" style={{ marginTop: 10 }}>
                      <li>{count(s.n_prices)} month-end prices published by AMFI, from {month(s.history_start)} to {month(s.as_of)}.</li>
                      <li>{count(s.n_closed)} closed funds are kept. Leaving them out would make past returns look {percent(b.survivor_bias.value, 1)} a year better than they were.</li>
                      <li>{count(s.quality.unlabelled_plans)} older plans are left out because no source says whether they paid dividends.</li>
                      <li>{count(s.quality.price_breaks + s.quality.twin_clashes)} monthly returns are removed because they were unit splits or the two plans of one fund disagreed.</li>
                      {s.quality.mislabelled.length > 0 && (
                        <li>The official file lists a Direct growth plan for these funds whose prices do not match their Regular plan, so it is not used: {s.quality.mislabelled.join(", ")}.</li>
                      )}
                      <li>Before 2019 there was no small-cap index fund to buy, so small-cap funds are compared with mid-cap ones for those years.</li>
                      <li>Funds are grouped by the last category they were filed under, which can differ from their category in earlier years.</li>
                    </ul>
                  </section>
                )}
              </Load>
            </>
          );
        }}
      </Load>
      </div>
    </>
  );
}
