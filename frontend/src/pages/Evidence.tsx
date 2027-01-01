import type { ReactNode } from "react";
import { useApi, type Evidence as Report, type Interval, type Summary } from "../api";
import { domainOf, LineChart, TableView, Whisker, WhiskerAxis } from "../charts";
import { count, month, percent, signed } from "../format";
import { NextStep, Parts, usePart, useTitle } from "../guide";
import { useFunds } from "../offline";
import { Hero, Load, Stats } from "../ui";
import { Lit } from "../visuals/Lit";
import { Spread } from "../visuals/Spread";

type Backtest = Report["backtest"];
type Name = Backtest["strategies"][number]["strategy"];

const LABELS: Record<Name, string> = {
  return_3y: "Best return over 3 years",
  return_1y: "Best return last year",
  skill: "Strongest return over index funds",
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

const at = (power: Report["power"], edge: number) => power.find((p) => Math.abs(p.edge - edge) < 1e-9)?.found ?? 0;

const PARTS = [
  { id: "commission", name: "Commission" },
  { id: "skill", name: "Skill" },
  { id: "winners", name: "Past winners" },
  { id: "data", name: "Data" },
];

/** One question, and its answer in a sentence or two. The tests behind it follow. */
function Answer({ ask, short, children }: { ask: string; short: string; children: ReactNode }) {
  return (
    <section className="answer">
      <h2>{ask}</h2>
      <p><strong>{short}</strong> {children}</p>
    </section>
  );
}

export function Evidence() {
  useTitle("Proof");
  const summary = useApi<Summary>("/api/summary");
  const evidence = useApi<Report>("/api/evidence");
  const { funds } = useFunds();
  const part = usePart(PARTS.map((p) => p.id));
  const following = PARTS[PARTS.findIndex((p) => p.id === part) + 1];
  return (
    <>
      <Hero field="plain">
        <h1>The fee is certain. The skill is not.</h1>
        <p className="lede">Four questions worth asking before you believe this site, with the tests behind each answer and where they are weak.</p>
      </Hero>
      <div className="body">
      <Parts label="Questions" parts={PARTS} at={part} />
      <div className="shell stack" key={part}>
      <Load state={summary}>
        {(s) => (
          <Load state={evidence}>
            {({ backtest: b, sensitivity, categories, power, steadiness, checks, lineage }) => {
              const results = ORDER.map((name) => b.strategies.find((x) => x.strategy === name)!);
              const domain = domainOf(results.map((r) => r.over_peers));
              const winners = results[0]!;
              const p = b.persistence;
              const direct = sensitivity.map((r) => r.direct_ahead);
              const regular = s.plans.regular;
              if (part === "commission") return (
                <>
                  <Answer ask="Is the commission real?" short={s.commission.n_regular_cheaper === 0 ? "Yes, in every fund we could compare." : `Yes, in ${count(s.commission.n_funds - s.commission.n_regular_cheaper)} of ${count(s.commission.n_funds)} funds.`}>
                    The typical Regular plan falls behind its Direct twin by {percent(s.commission.median, 2)} a year.
                  </Answer>
                  <section className="panel">
            <h3 className="h2">Every dot is a fund{s.commission.n_regular_cheaper === 0 && ", and none is free"}</h3>
            <p>
              A fund's two plans hold the same shares, so the gap in their returns is the commission. Regular returned less
              than Direct in {count(s.commission.n_funds - s.commission.n_regular_cheaper)} of {count(s.commission.n_funds)} funds.
              Pick a dot to see its fund.
            </p>
            {funds && funds.length > 0 && <Spread funds={funds} typical={s.commission.median} />}
            <Stats
              items={[
                ["Typical cost a year", percent(s.commission.median, 2)],
                ["Cheapest 5% of funds, up to", percent(s.commission.low, 2)],
                ["Dearest 5%, from", percent(s.commission.high, 2)],
              ]}
            />
          </section>
                  <section className="panel">
                <h3 className="h2">Does the commission stay the same?</h3>
                <p>
                  Your switch plan assumes each fund keeps charging what it charges now. We checked that against the past, by
                  comparing each fund's commission over the last three years with the three years before.
                </p>
                <Stats
                  items={[
                    ["Half of the funds changed by less than", `${(100 * steadiness.typical_miss).toFixed(2)} points`],
                    ["Nine in ten changed by less than", `${(100 * steadiness.large_miss).toFixed(2)} points`],
                    ["Typical commission, then and now", `${percent(steadiness.before, 2)}, ${percent(steadiness.after, 2)}`],
                    ["Funds compared", count(steadiness.n_funds)],
                  ]}
                />
              </section>
                  <section className="panel">
                <h3 className="h2">By category</h3>
                <p>Open funds only. The last two columns are the average yearly return above index funds.</p>
                <div className="scroll">
                  <table>
                    <thead><tr><th>Category</th><th className="num">Funds</th><th className="num">Typical commission</th><th className="num">Direct plans</th><th className="num">Regular plans</th></tr></thead>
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
                </>
              );
              if (part === "skill") return (
                <>
                  <Answer ask="Do managers earn the commission back?" short={regular.ahead === 0 ? "It cannot be shown for any Regular plan." : `It can be shown for ${count(regular.ahead)} of ${count(regular.judged)} Regular plans.`}>
                    Some managers probably are skilled, but past returns are too noisy to say which ones.
                  </Answer>
                  <section className="panel">
            <h3 className="h2">Tested against luck</h3>
            <p>
              Each fund is compared with the mix of index funds that behaves most like it. To see what luck alone does, we removed every manager's edge from the real returns and ran the same test {count(s.plans.direct.luck_runs)} times. That shows how
              many funds would look skilled if nobody were.
            </p>
            <div className="two">
              {(["direct", "regular"] as const).map((plan) => <Lit key={plan} plan={plan} total={s.plans[plan].judged} lit={s.plans[plan].ahead} />)}
            </div>
            <div className="scroll">
              <table>
                <thead>
                  <tr><th>Plan</th><th className="num">Funds judged</th><th className="num">Average return a year above index funds, with 95% range</th><th className="num">Shown to beat index funds</th><th className="num">Expected from luck alone</th></tr>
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
                  <section className="panel">
                    <h3 className="h2">What this test would miss</h3>
                    <p>
                      A strict test can miss real skill, so we measured how much. We gave one fund in ten a true edge and counted
                      how many the test found. It finds {percent(at(power, 0.05), 0)} of managers who are 5% a year ahead, but
                      only {percent(at(power, 0.03), 0)} of those who are 3% ahead.
                    </p>
                    <LineChart
                      title="Share of skilled managers the test finds, by the size of their edge"
                      labels={power.map((p) => `${(100 * p.edge).toFixed(0)}% a year`)}
                      format={(v) => percent(v, 0)}
                      series={[{ name: "Skilled managers found", color: "var(--direct)", values: power.map((p) => p.found) }]}
                    />
                    <p style={{ marginTop: 20 }}>
                      So {count(s.plans.regular.ahead)} of {count(s.plans.regular.judged)} does not mean no manager has skill.
                      Before the strict correction, {count(s.plans.regular.strong)} Regular plans look strong, where luck alone would
                      give about {s.plans.regular.strong_by_luck.toFixed(0)}. {s.plans.regular.strong > 2 * s.plans.regular.strong_by_luck
                        ? "Some of them probably are skilled, but the data cannot say which ones. The commission is charged either way."
                        : "That is little more than chance."}
                    </p>
                  </section>
                  <section className="panel">
                <h3 className="h2">How much the count depends on our choices</h3>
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
                </>
              );
              if (part === "winners") return (
                <>
                  <Answer ask="Can I just buy past winners?" short={`${pickingVerdict(winners.over_peers)}.`}>
                    Funds with the best three years beat their category by {signed(winners.over_peers.value)} a year on average, with a likely range of {signed(winners.over_peers.low)} to {signed(winners.over_peers.high)}, before tax and exit loads. That was {halves(b.by_year, "return_3y").map(([when, value]) => `${signed(value)} in ${when}`).join(", then ")}.
                  </Answer>
                  <section className="panel">
                <h3 className="h2">Past winners, tested over {b.years.length} years</h3>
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
                  The ranges allow for having tried {results.length} strategies at once. They are before the tax and exit load of
                  switching every year.
                </p>
              </section>
                  <section className="panel">
                <h3 className="h2">3-year winners, year by year</h3>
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
                <h3 className="h2">Do winners stay winners?</h3>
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
                </>
              );
              return (
                <>
                  <Answer ask="Can I trust these numbers?" short={checks.every((c) => c.passed) ? "They passed every check we set." : "Some checks failed."}>
                    They come from {count(s.n_prices)} official prices, and what was left out is listed here.
                  </Answer>
                  <section className="panel">
                    <h3 className="h2">The data, and what was left out</h3>
                    <ul className="plain" style={{ marginTop: 10 }}>
                      <li>{count(s.n_prices)} month-end prices published by AMFI, from {month(s.history_start)} to {month(s.as_of)}.</li>
                      <li>{count(s.n_closed)} closed funds are kept. Leaving them out would have made the average pick look about {percent(b.survivor_bias.value, 1)} a year better ({signed(b.survivor_bias.low, 2)} to {signed(b.survivor_bias.high, 2)}).</li>
                      <li>{count(s.quality.unlabelled_plans)} older plans are left out because no source says whether they paid dividends.</li>
                      <li>{count(s.quality.price_breaks + s.quality.twin_clashes)} monthly returns are removed because they were unit splits or the two plans of one fund disagreed.</li>
                      {s.quality.mislabelled.length > 0 && (
                        <li>The official file lists a Direct growth plan for these funds whose prices do not match their Regular plan, so it is not used: {s.quality.mislabelled.join(", ")}.</li>
                      )}
                      <li>Before 2019 there was no small-cap index fund to buy, so small-cap funds are compared with mid-cap ones for those years.</li>
                      <li>Funds are grouped by the last category they were filed under, which can differ from their category in earlier years.</li>
                    </ul>
                  </section>
                  <section className="panel">
                <h3 className="h2">Checked before it is published</h3>
                <p>
                  Every new set of numbers has to pass these checks. If one fails, nothing is published and the last good numbers stay.
                </p>
                <div className="scroll">
                  <table>
                    <thead><tr><th>Check</th><th>Found</th><th>Allowed</th><th>Result</th></tr></thead>
                    <tbody>
                      {checks.map((c) => (
                        <tr key={c.name}><td>{c.name}</td><td>{c.found}</td><td className="dim">{c.limit}</td><td>{c.passed ? "Passed" : <strong>Failed</strong>}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="dim small" style={{ marginTop: 16 }}>
                  Built from {count(lineage.files)} source files, each recorded by its SHA-256. Running <code>quantara verify</code>{" "}
                  on the same files and code repeats the build and compares it with this result: <code className="hash">{lineage.results}</code>
                </p>
              </section>
                </>
              );
            }}
          </Load>
        )}
      </Load>
      {following ? (
        <NextStep title={`Next question: ${{ skill: "do managers earn it back?", winners: "can I just buy past winners?", data: "can I trust these numbers?" }[following.id]}`} to={`?part=${following.id}`} action="Continue" or={{ to: "/estimate", action: "Check my cost" }}>
          Each answer comes first, and the tests are below it.
        </NextStep>
      ) : (
        <NextStep title="Now see it for your own funds" to="/estimate" action="Check my cost" or={{ to: "/funds", action: "Look up a fund" }}>
          Add a fund and a rough amount. Nothing you type leaves your browser.
        </NextStep>
      )}
      </div>
      </div>
    </>
  );
}
