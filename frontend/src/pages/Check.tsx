import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useApi, type FundCard, type FundPage, type Summary } from "../api";
import { LineChart } from "../charts";
import { count, month, percent, rupees, rupeesRound } from "../format";
import { FundFinder } from "../FundFinder";
import { commissionCost, futureValue, load, save, type Holding } from "../project";
import { Hero, Load, Running, Slider, VerdictMark } from "../ui";

const LIMIT = 50;

function Amount({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      value={value ? count(value) : ""}
      placeholder="0"
      onChange={(e) => onChange(Math.min(Number(e.target.value.replace(/\D/g, "")), 1e11))}
    />
  );
}

/** What the same money becomes in each plan, year by year. */
function Growing({ parts, years, growth }: { parts: { value: number; monthly: number; commission: number }[]; years: number; growth: number }) {
  const at = Array.from({ length: years + 1 }, (_, y) => y);
  const sum = (y: number, rate: (commission: number) => number) =>
    parts.reduce((total, p) => total + futureValue(p.value, p.monthly, rate(p.commission), y), 0);
  return (
    <LineChart
      title="What the same money becomes in each plan"
      height={280}
      gap
      labels={at.map((y) => (y ? `Year ${y}` : "Now"))}
      format={rupeesRound}
      say={rupees}
      series={[
        { name: "In Direct plans", color: "var(--direct)", values: at.map((y) => sum(y, () => growth)) },
        { name: "In Regular plans", color: "var(--regular)", values: at.map((y) => sum(y, (c) => (1 + growth) * (1 - c) - 1)) },
      ]}
    />
  );
}

export function Check() {
  const summary = useApi<Summary>("/api/summary");
  const [holdings, setHoldings] = useState<Holding[]>(() => load());
  const [years, setYears] = useState(15);
  const [growth, setGrowth] = useState(10);
  useEffect(() => save(holdings), [holdings]);

  const ids = holdings.map((h) => `ids=${h.id}`).join("&");
  const details = useApi<FundPage>(`/api/funds?status=all&limit=${LIMIT}&${ids || "ids=0"}`);
  const known = new Map(details.data?.items.map((f) => [f.fund_id, f]));

  const change = (id: number, patch: Partial<Holding>) =>
    setHoldings((all) => all.map((h) => (h.id === id ? { ...h, ...patch } : h)));
  const add = (fund: FundCard) =>
    setHoldings((all) =>
      all.length >= LIMIT || all.some((h) => h.id === fund.fund_id)
        ? all
        : [...all, { id: fund.fund_id, plan: fund.has_regular ? "regular" : "direct", value: 0, monthly: 5000 }],
    );

  const costs = holdings.map((h) => {
    const commission = known.get(h.id)?.commission;
    return commission == null ? null : commissionCost(h, commission, growth / 100, years);
  });
  const total = costs.reduce((sum, c) => sum + (c?.total ?? 0), 0);
  const thisYear = costs.reduce((sum, c) => sum + (c?.thisYear ?? 0), 0);
  const regular = holdings.some((h) => h.plan === "regular");
  const parts = holdings.flatMap((h) => {
    const commission = known.get(h.id)?.commission;
    return h.plan === "regular" && commission != null ? [{ value: h.value, monthly: h.monthly, commission }] : [];
  });
  const sliders = (
    <div className="sliders two-up">
      <Slider label="Years" value={years} min={1} max={40} say={(v) => `${v} ${v === 1 ? "year" : "years"}`} onChange={setYears} />
      <Slider label="Growth a year, before commission" value={growth} min={0} max={20} say={(v) => `${v}%`} onChange={setGrowth} />
    </div>
  );

  return (
    <>
      <Hero field="regular">
        <h1>What is your mutual fund really costing you?</h1>
        <p className="lede">Add the funds you own. A rough value is enough, and nothing you type leaves this browser.</p>
        <FundFinder label="Add a fund you own" placeholder="Add a fund you own, such as HDFC Flexi Cap" onPick={add} />
      </Hero>
      <div className="shell stack">

      {holdings.length === 0 ? (
        <Load state={summary}>
          {(s) => (
            <section className="weigh">
              <div>
                <h2>A typical example</h2>
                <p className="dim">{rupees(s.example.monthly)} a month for {s.example.years} years, growing {percent(s.example.growth)} a year</p>
                <p className="big">{rupees(s.example.lost)}</p>
                <p>
                  is lost to commission. The Direct plan would reach {rupees(s.example.direct)} and the Regular plan{" "}
                  {rupees(s.example.regular)}, from {rupees(s.example.invested)} invested. The growth is an assumption, not a
                  forecast.
                </p>
              </div>
              <Growing parts={[{ value: 0, monthly: s.example.monthly, commission: s.commission.median }]} years={s.example.years} growth={s.example.growth} />
            </section>
          )}
        </Load>
      ) : (
        <>
          <section>
            <div className="scroll">
              <table className="cards">
                <thead>
                  <tr>
                    <th>Fund</th>
                    <th>Your plan</th>
                    <th className="num">Value today (₹)</th>
                    <th className="num">Monthly SIP (₹)</th>
                    <th className="num">Commission a year</th>
                    <th className="num">Cost over {years} years</th>
                    <th>Manager's record</th>
                    <th aria-label="Remove" />
                  </tr>
                </thead>
                <tbody>
                  {holdings.map((h, i) => {
                    const fund = known.get(h.id);
                    const name = fund?.name ?? "Loading…";
                    const verdict = h.plan === "direct" ? fund?.direct_verdict : fund?.regular_verdict;
                    const cost = costs[i];
                    return (
                      <tr key={h.id}>
                        <td className="name"><Link to={`/funds/${h.id}`}>{name}</Link></td>
                        <td data-label="Your plan">
                          <select aria-label={`Plan for ${name}`} value={h.plan} onChange={(e) => change(h.id, { plan: e.target.value as Holding["plan"] })}>
                            <option value="regular">Regular</option>
                            <option value="direct">Direct</option>
                          </select>
                        </td>
                        <td className="num" data-label="Value today (₹)"><Amount label={`Value today of ${name}`} value={h.value} onChange={(value) => change(h.id, { value })} /></td>
                        <td className="num" data-label="Monthly SIP (₹)"><Amount label={`Monthly SIP in ${name}`} value={h.monthly} onChange={(monthly) => change(h.id, { monthly })} /></td>
                        <td className="num" data-label="Commission a year">{h.plan === "direct" ? "None" : fund?.commission != null ? percent(fund.commission, 2) : "Unknown"}</td>
                        <td className="num" data-label={`Cost over ${years} years`}>{cost ? rupees(cost.total) : fund ? "Unknown" : "…"}</td>
                        <td data-label="Manager's record">{verdict ? <VerdictMark verdict={verdict} /> : <span className="dim">Not judged</span>}</td>
                        <td><button className="link" aria-label={`Remove ${name}`} onClick={() => setHoldings((all) => all.filter((x) => x.id !== h.id))}>Remove</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="weigh">
            <div>
            <h2>What commission takes over the next {years} years</h2>
            <p className="big"><Running value={total}>{rupees}</Running></p>
            <p>
              {regular
                ? `About ${rupees(thisYear)} of that is this year. The rest is commission in later years, which rises with your balance, and the growth you miss on it.`
                : "You hold Direct plans, so no commission is taken from your returns."}
            </p>
            {sliders}
            </div>
            {parts.some((p) => p.value || p.monthly) && <Growing parts={parts} years={years} growth={growth / 100} />}
          </section>

          {regular && (
            <section>
              <h2>What you can do about it</h2>
              <ul className="plain" style={{ marginTop: 10 }}>
                <li>New money is the easy part. Point your next SIP at the Direct plan of the same fund, on the fund house's own site or any platform that offers Direct plans. Nothing is sold, so there is no tax.</li>
                <li>Moving money already invested counts as a sale, so tax can be due. There is no exit load between plans of the same fund. <Link to="/">Your statement shows which units to switch, and when</Link>.</li>
                <li>Commission pays for advice. If your distributor gives you advice you value, compare it with the amount above.</li>
              </ul>
            </section>
          )}
        </>
      )}
      <Load state={summary}>
        {(s) => (
          <p className="dim small">
            Amounts you enter stay in this browser and are never sent anywhere. Prices are from AMFI, up to{" "}
            {month(s.as_of)}. Growth is your assumption, not a forecast. This is information, not financial advice.
          </p>
        )}
      </Load>
      </div>
    </>
  );
}
