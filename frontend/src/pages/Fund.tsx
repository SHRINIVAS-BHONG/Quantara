import { Link, useNavigate, useParams } from "react-router";
import { useApi, type FundDetail } from "../api";
import { domainOf, LineChart, TableView, Whisker, WhiskerAxis } from "../charts";
import { count, month, percent, rupees, signed } from "../format";
import { NextStep, useTitle } from "../guide";
import { addHolding } from "../project";
import { Hero, Load, Stats, VerdictMark } from "../ui";

const rate = (v: number | null | undefined) => (v == null ? <span className="dim">No data</span> : percent(v, 1));

function record(f: FundDetail) {
  return (["direct", "regular"] as const).flatMap((plan) => {
    const [value, low, high, verdict] = [f[`${plan}_edge`], f[`${plan}_low`], f[`${plan}_high`], f[`${plan}_verdict`]];
    if (value == null || low == null || high == null || !verdict) return [];
    return [{ plan: plan === "direct" ? "Direct plan" : "Regular plan", interval: { value, low, high }, verdict }];
  });
}

export function Fund() {
  const { id = "" } = useParams();
  const state = useApi<FundDetail>(`/api/funds/${encodeURIComponent(id)}`);
  const go = useNavigate();
  useTitle(state.data?.name ?? "Fund");
  return (
    <Load state={state} page>
      {(f) => {
        const plans = record(f);
        const domain = domainOf(plans.map((p) => p.interval));
        const lines = [
          { name: "Direct plan", color: "var(--direct)", key: "direct" as const },
          { name: "Regular plan", color: "var(--regular)", key: "regular" as const },
          { name: "Matching index funds", color: "var(--muted-mark)", key: "mix" as const },
        ].filter((l) => f.growth.some((g) => g[l.key] != null));
        const end = f.growth.at(-1);
        return (
          <>
            <Hero field="plain">
              <nav className="small trail" aria-label="Where you are"><Link to="/funds">Funds</Link><Link to={`/funds?category=${encodeURIComponent(f.category)}`}>{f.category}</Link><span aria-current="page">{f.name}</span></nav>
              <h1>{f.name}</h1>
              {f.alive && f.commission != null && (
                <p className="lede">On ₹10 lakh, the Regular plan takes about {rupees(1_000_000 * f.commission)} in commission each year. The Direct plan is the same fund and takes none.</p>
              )}
              {!f.alive && <p className="lede">This fund closed or merged. Its last price was in {month(f.last_month)}.</p>}
              <Stats
              items={[
                ["Regular plan's commission a year", f.commission == null ? "Unknown" : percent(f.commission, 2)],
                ...(f.direct_edge == null ? [] : [["Direct plan's return a year above index funds", signed(f.direct_edge)] as [string, string]]),
                ...(f.regular_edge == null ? [] : [["Regular plan's return a year above index funds", signed(f.regular_edge)] as [string, string]]),
              ]}
              />
              {f.alive && f.commission != null && (
                <div className="actions" style={{ marginTop: 32 }}>
                  <button className="primary" onClick={() => { addHolding(f.fund_id); void go("/estimate"); }}>I own this. Add it to my cost</button>
                </div>
              )}
            </Hero>
            <div className="shell stack">
            {f.growth.length > 0 && (
              <section className="panel">
                <h2>Growth of ₹100</h2>
                <p>
                  Since {month(f.growth[0]!.month)}.
                  {end?.direct != null && end.regular != null &&
                    ` The gap between Direct (₹${count(end.direct)}) and Regular (₹${count(end.regular)}) is commission.`}
                </p>
                <LineChart
                  title="Growth of 100 rupees"
                  gap={lines.length > 1 && lines[1]!.key === "regular"}
                  height={320}
                  labels={f.growth.map((g) => month(g.month))}
                  format={(v) => `₹${count(v)}`}
                  series={lines.map((l) => ({ name: l.name, color: l.color, values: f.growth.map((g) => g[l.key]), quiet: l.key === "mix" }))}
                />
                <TableView
                  head={["Month", ...lines.map((l) => l.name)]}
                  rows={f.growth.filter((_, i) => (f.growth.length - 1 - i) % 12 === 0).map((g) => [month(g.month), ...lines.map((l) => count(g[l.key] ?? 0))])}
                />
              </section>
            )}
            <div className="two">
              <section className="panel">
                <h2>Has the manager beaten index funds?</h2>
                {plans.length ? (
                  <>
                    <p>The dot is the average yearly return above matching index funds, and the line is its 95% range. With hundreds of funds tested, some lines clear zero by luck, so the verdict needs stronger proof than that.</p>
                    <div className="scroll"><table>
                      <tbody>
                        {plans.map((p) => (
                          <tr key={p.plan}>
                            <td>{p.plan}</td>
                            <td className="whisker"><Whisker interval={p.interval} domain={domain} label={p.plan} conclusive={p.verdict !== "unproven"} /></td>
                            <td><VerdictMark verdict={p.verdict} /></td>
                          </tr>
                        ))}
                        <tr><td /><td className="whisker"><WhiskerAxis domain={domain} /></td><td /></tr>
                      </tbody>
                    </table></div>
                  </>
                ) : (
                  <p>Not judged. It has under three years of comparable history, or it sticks to one sector, which index funds cannot fairly stand in for.</p>
                )}
              </section>
              <section className="panel">
                <h2>Returns a year</h2>
                <p>To {month(f.last_month)}.</p>
                <table>
                  <thead><tr><th>Period</th><th className="num">Direct</th><th className="num">Regular</th><th className="num">Index funds</th></tr></thead>
                  <tbody>
                    {f.returns.map((r) => (
                      <tr key={r.years}>
                        <td>{r.years} years</td>
                        <td className="num">{rate(r.direct)}</td><td className="num">{rate(r.regular)}</td><td className="num">{rate(r.mix)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>
            {f.mix.length > 0 && (
              <section className="panel">
                <h2>Which index funds it is compared with</h2>
                <p>
                  This mix of index funds explains {percent(f.r2 ?? 0)} of the fund's monthly ups and downs. The mix uses
                  real funds anyone can buy, so its returns already include their costs.
                </p>
                <Stats items={f.mix.map((m) => [m.label, percent(m.weight)])} />
              </section>
            )}
            <NextStep title="Thinking of switching?" to="/plan" action="Make my plan" or={{ to: "/funds", action: "Look up another fund" }}>
              Your statement is enough to work out which units to move to Direct, and when, with the least tax.
            </NextStep>
            </div>
          </>
        );
      }}
    </Load>
  );
}
