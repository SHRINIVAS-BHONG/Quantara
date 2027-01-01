import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { calendarFile, download, reminders } from "../calendar";
import { LineChart } from "../charts";
import { count, day, daysBetween, percent, rupees, rupeesRound, today as todayHere, units } from "../format";
import { Parts, usePart, Way } from "../guide";
import { useKept } from "../kept";
import { advise, taxOf, type Kind, type Step } from "../planner";
import type { Person, Position } from "../portfolio";
import { commissionCost } from "../project";
import { tryToSend, type Attempt } from "../seal";
import type { Statement } from "../statement";
import { TAX, taxYear } from "../tax";
import { Copy, Hero, Running, Slider } from "../ui";
import { Allowance } from "../visuals/Allowance";
import { Journey } from "../visuals/Journey";
import { Queue } from "../visuals/Queue";

export interface Loaded {
  statement: Statement;
  people: Person[];
  sample: boolean;
}

const CHOICES: Record<Kind, string> = {
  free: "Only what is tax-free each year",
  best: "Pay some tax now, the rest tax-free each year",
  all: "Everything as soon as possible",
};

/** The same three, short enough for a chart. */
const SHORT: Record<Kind, string> = { free: "Tax-free only", best: "Some tax now", all: "All at once" };

const taxLine = (step: Step) =>
  step.tax < 1
    ? "No tax: the gains fit in your yearly tax-free allowance."
    : `Set aside ${rupees(step.tax)} for tax on ${rupees(step.gain)} of gains.`;

function StepTable({ step, holdings }: { step: Step; holdings: Position[] }) {
  return (
    <div className="scroll">
      <table className="cards">
        <thead>
          <tr>
            <th>Fund</th>
            <th>Folio</th>
            <th className="num">Units to switch</th>
            <th className="num">Worth about</th>
            <th className="num">Gain for tax</th>
          </tr>
        </thead>
        <tbody>
          {step.moves.map((m) => {
            const held = holdings[m.holding]!;
            return (
              <tr key={held.key}>
                <td className="name">{held.name}</td>
                <td data-label="Folio">{held.folio}</td>
                <td className="num" data-label="Units to switch">
                  <span className="units"><Copy text={m.units.toFixed(3)} label={`Copy units of ${held.name}`} /> <strong>{units(m.units)}</strong>{held.units - m.units < 0.001 && <span className="dim"> (all)</span>}</span>
                </td>
                <td className="num" data-label="Worth about">{rupees(m.worth)}</td>
                <td className="num" data-label="Gain for tax">{rupees(m.gain)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** What to do first, and how long there is to do it. */
function Next({ step, today, yearEnd, names, onSteps }: { step: Step; today: string; yearEnd: string; names: string[]; onSteps: () => void }) {
  const now = step.day === today;
  const left = daysBetween(today, now ? yearEnd : step.day);
  return (
    <aside className="card next">
      <p className="dim small">{now ? `First step, before ${day(yearEnd)}` : `First step, from ${day(step.day)}`}</p>
      <p className="big">{count(left)} {left === 1 ? "day" : "days"} {now ? "left" : "to go"}</p>
      <ul>
        {step.moves.slice(0, 3).map((m) => (
          <li key={m.holding}><span>{names[m.holding]}</span><strong>{units(m.units)} units</strong></li>
        ))}
        {step.moves.length > 3 && <li className="dim">and {step.moves.length - 3} more</li>}
      </ul>
      <p className="small">
        {!now
          ? "Nothing needs switching before then."
          : step.filled >= 1
            ? "This uses your tax-free allowance for the year. What is left of it on 31 March is lost."
            : "None of these units has a gain to tax."}
      </p>
      <Link className="button" to="?part=steps" onClick={onSteps}>See every step</Link>
    </aside>
  );
}

/** Lets anyone check the promise instead of believing it. */
function Sealed({ onClose }: { onClose: () => void }) {
  const [attempts, setAttempts] = useState<Attempt[] | null>(null);
  const [busy, setBusy] = useState(false);
  const held = attempts?.every((a) => a.blocked);
  return (
    <section className="proof no-print">
      <div>
        <h2>This tab is cut off from the internet</h2>
        <p className="sub">Your browser refuses every request this page tries to make, even to this site. That is why some links open in a new tab.</p>
        <p className="sub">Closing the statement ends this and wipes it from memory.</p>
        <p className="actions" style={{ marginTop: 18 }}><button onClick={onClose}>Close and forget this statement</button></p>
      </div>
      <div>
        <h3>Test it yourself</h3>
        <p className="sub" style={{ marginBottom: 16 }}>This makes the page try to contact its own server in four ways. It sends only the word "test", and each try should be blocked.</p>
        <button disabled={busy} onClick={() => { setBusy(true); void tryToSend().then((found) => { setAttempts(found); setBusy(false); }); }}>
          {busy ? "Trying…" : "Try to send something out"}
        </button>
        <div role="status">
          {attempts && (
            <>
              <p className="sealed-result"><strong>{held ? "Your browser blocked every attempt" : "Not every attempt was reported as blocked"}</strong></p>
              <ul className="plain">{attempts.map((a) => <li key={a.way}>{a.way}: {a.blocked ? "blocked" : "no block reported"}</li>)}</ul>
              {!held && <p className="small">Close the statement if you did not expect this.</p>}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export function Result({ loaded, onClose }: { loaded: Loaded; onClose: () => void }) {
  const { statement, people, sample } = loaded;
  const [who, setWho] = useKept("who", 0);
  const [years, setYears] = useKept("years", 10);
  const [growth, setGrowth] = useKept("growth", 10);
  const person = people[who]!;
  const [chosen, setChosen] = useKept<Kind | null>("chosen", null);
  const [used, setUsed] = useKept<Record<string, number>>("used", {});
  const [picked, setPicked] = useKept<string | null>("picked", null);
  const taken = used[person.id] ?? person.allowanceUsed;
  const today = todayHere();

  const planned = useMemo(() => person.positions.filter((p) => p.holding), [person]);
  const settings = useDeferredValue(useMemo(() => ({ years, growth, taken }), [years, growth, taken]));
  const advice = useMemo(
    () =>
      planned.length
        ? advise(planned.map((p) => p.holding!), {
            today,
            years: settings.years,
            growth: settings.growth / 100,
            allowanceUsed: settings.taken,
          })
        : null,
    [planned, today, settings],
  );

  const names = planned.map((p) => p.name);
  const yearly = planned.reduce((sum, p) => sum + (p.value ?? 0) * p.commission!, 0);
  const sips = person.positions.filter((p) => p.plan === "regular" && p.sip > 0 && p.commission != null);
  const sipSaved = sips.reduce(
    (sum, p) => sum + commissionCost({ id: 0, plan: "regular", value: 0, monthly: p.sip }, p.commission!, settings.growth / 100, settings.years).total,
    0,
  );
  const suggested = advice?.choices.find((c) => c.kind === advice.pick);
  const plan = advice?.choices.find((c) => c.kind === chosen) ?? suggested;
  const dearer = advice?.choices.filter((c) => taxOf(c) > taxOf(suggested!) + 1).sort((a, b) => b.final - a.final)[0];
  const steps = plan?.steps ?? [];
  const startsNow = steps[0]?.day === today;
  const near = startsNow ? 2 : 1; // Steps close enough to act on. Later ones will change with prices.
  const benefit = advice && plan ? plan.final - advice.stay : 0;
  const tax = plan ? taxOf(plan) : 0;
  const yearEnd = `${taxYear(today) + 1}-03-31`;
  const rows = statement.schemes.reduce((sum, s) => sum + s.rows.length, 0);
  const wrong = statement.schemes.filter((s) => !s.addsUp).length;
  const order = advice ? steps.map((s) => advice.days.indexOf(s.day)) : [];

  const parts = [
    ...(plan ? [{ id: "steps", name: "What to do" }, { id: "options", name: "Options" }] : []),
    { id: "funds", name: "Your funds" },
    { id: "privacy", name: "Privacy" },
  ];
  const at = usePart(parts.map((p) => p.id));
  const body = useRef<HTMLDivElement>(null);
  const toSteps = () => body.current?.scrollIntoView?.({ behavior: "smooth" });

  const show = (date: string) => {
    setPicked(date);
    document.getElementById(`step-${date}`)?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  };

  return (
    <>
      <Hero field="direct">
        <Way at={3} />
        <div className={plan && steps.length ? "opening verdict-row" : "opening alone"}>
          <div>
            <p className="small no-print">
              {sample ? "An example: a made-up investor, with real funds and prices" : `Statement up to ${day(statement.to)}`}
              {" · "}
              <button className="link" onClick={onClose}>Close this statement</button>
            </p>
            <h1>
              {!advice
                ? "There is nothing here to switch"
                : benefit < 1000
                  ? "Switching would gain you almost nothing"
                  : <>Switching leaves you about <span className="amount"><Running value={benefit}>{rupees}</Running></span> better off{tax < 1 ? ", with no tax to pay for it" : " after tax"}</>}
            </h1>
            <p className="lede">
              {plan
                ? <>
                    That is in {settings.years} {settings.years === 1 ? "year" : "years"}, if your funds grow {settings.growth}% a year.
                    {plan.aheadAfter === 1 && " You come out ahead even if you sell everything after one year."}
                    {plan.aheadAfter != null && plan.aheadAfter > 1 && ` You come out ahead if you stay invested for ${plan.aheadAfter} years or more.`}
                  </>
                : "None of the funds below is a Regular plan that this can plan for. The list says why."}
            </p>
            {plan && (
              <dl className="facts on-field">
                <div><dd>{rupees(yearly)}</dd><dt>commission you pay now, every year</dt></div>
                <div><dd>{tax < 1 ? "None" : rupees(tax)}</dd><dt>tax to switch, over all steps</dt></div>
                <div className="no-print"><dd>{count(rows)}</dd><dt>{wrong ? `transactions read. ${wrong} of ${statement.schemes.length} funds did not add up` : "transactions read, and every balance adds up"}</dt></div>
              </dl>
            )}
          </div>
          {plan && steps[0] && <Next step={steps[0]} today={today} yearEnd={yearEnd} names={names} onSteps={toSteps} />}
        </div>
      </Hero>

      <div className="body" ref={body}>
      <Parts label="Parts of your plan" parts={parts} at={at} />
      <div className="shell stack">
        {people.length > 1 && (
          <div className="filters no-print">
            <label>
              Whose funds
              <select value={who} onChange={(e) => { setWho(Number(e.target.value)); setPicked(null); }}>
                {people.map((p, i) => <option key={p.id} value={i}>{p.name || `Investor ${i + 1}`}</option>)}
              </select>
            </label>
            <p className="dim small">Each person has their own tax-free allowance, so each gets their own plan.</p>
          </div>
        )}

        {advice && plan && (
          <>
            {at === "options" && (
            <section className="no-print">
              <h2>Compare your options</h2>
              <p className="sub">Switching faster saves more commission but can mean paying tax. Set how long you will stay invested, then pick an option. The steps follow your choice.</p>
              <div className="sliders">
                <Slider label="Years until you need the money" value={years} min={1} max={30} say={(v) => `${v} ${v === 1 ? "year" : "years"}`} onChange={setYears} />
                <Slider label="Growth a year, before commission" value={growth} min={0} max={20} say={(v) => `${v}%`} onChange={setGrowth} />
                <label className="field">
                  Long-term gains already taken this tax year (₹)
                  <input inputMode="numeric" value={taken ? count(taken) : ""} placeholder="0" onChange={(e) => setUsed({ ...used, [person.id]: Math.min(Number(e.target.value.replace(/\D/g, "")), 1e10) })} />
                  <span className="small">{person.allowanceUsed > 0 ? `The statement shows ${rupees(person.allowanceUsed)}. ` : ""}Add gains on shares and funds not on it.</span>
                </label>
              </div>
              <div className="weigh">
                <fieldset>
                  <legend className="small dim">How to switch</legend>
                  {advice.choices.map((c) => (
                    <label key={c.kind} className={c === plan ? "choice on" : "choice"}>
                      <input type="radio" name="choice" checked={c === plan} onChange={() => { setChosen(c.kind); setPicked(null); }} />
                      <span className="choice-name">{advice.choices.length === 1 ? "Switch, with no tax" : CHOICES[c.kind]}{c.kind === advice.pick && <span className="tag">Suggested</span>}</span>
                      <span className="choice-gain"><strong><Running value={c.final - advice.stay}>{rupees}</Running></strong> better off</span>
                      <span className="choice-tax">{taxOf(c) < 1 ? "No tax" : `${rupees(taxOf(c))} tax`}</span>
                    </label>
                  ))}
                  {dearer && taxOf(suggested!) < 1 && (
                    <p className="dim small">
                      {dearer.final - suggested!.final > 1000
                        ? `Paying ${rupees(taxOf(dearer))} of tax would add only about ${rupees(dearer.final - suggested!.final)} more by the end. The tax is certain and the growth is not, so the tax-free plan is suggested.`
                        : "Paying tax to switch sooner would not leave you with more, so the tax-free plan is suggested."}
                    </p>
                  )}
                </fieldset>
                <div>
                  <h3>How far ahead of doing nothing, by the year you sell everything</h3>
                  <LineChart
                    title="How far ahead of doing nothing, by the year you sell"
                    height={300}
                    labels={plan.ahead.map((_, i) => `Year ${i + 1}`)}
                    format={rupeesRound}
                    say={rupees}
                    zero="Doing nothing"
                    series={advice.choices.map((c) => ({
                      name: advice.choices.length === 1 ? "Switch, with no tax" : SHORT[c.kind],
                      color: c === plan ? "var(--direct)" : `var(--quiet-${advice.choices.filter((x) => x !== plan).indexOf(c) + 1})`,
                      values: c.ahead,
                      quiet: c !== plan,
                      ...(c === plan && { end: rupees(c.ahead.at(-1)!) }),
                    }))}
                  />
                  <p className="dim small">After all tax. If you do nothing you would have {rupees(advice.stay)} after {settings.years} {settings.years === 1 ? "year" : "years"}, and {rupees(plan.final)} with this plan.</p>
                </div>
              </div>
              <p className="actions" style={{ marginTop: 36 }}><Link className="button" to="?part=steps">See the steps for this option</Link></p>
            </section>
            )}
            <section className={at === "steps" ? "sheet" : "sheet paper-only"} id="steps">
              <div className="sheet-head">
                <h2>What to do</h2>
                <div className="actions no-print">
                  {steps.length > 0 && <button onClick={() => download("switch-plan.ics", "text/calendar", calendarFile(reminders(steps, names, today, yearEnd), today))}>Add reminders to calendar</button>}
                  <button onClick={() => window.print()}>Print</button>
                </div>
              </div>
              <p className="dim small">
                {person.name && `${person.name}. `}Made on {day(today)} from a statement up to {day(statement.to)}, using tax rates for {TAX.year}.
              </p>
              <p className="chosen no-print">
                <span>Option in use: <strong>{advice.choices.length === 1 ? "switch, with no tax" : CHOICES[plan.kind]}</strong>, for {settings.years} {settings.years === 1 ? "year" : "years"} at {settings.growth}% growth a year.</span>
                <Link to="?part=options">Change the option</Link>
              </p>
              <ol className="todo">
                {sips.length > 0 && (
                  <li>
                    <h3>Send new money to Direct</h3>
                    <p>
                      Stop {sips.length === 1 ? "this monthly payment" : "these monthly payments"} and start the same in the Direct plan of the same fund. Nothing is sold,
                      so there is no tax. This saves about {rupees(sipSaved)} more over {settings.years} years, on top of the figure above.
                    </p>
                    <ul className="plain">{sips.map((p) => <li key={p.key}>{p.name}: {rupees(p.sip)} a month</li>)}</ul>
                  </li>
                )}
                {steps.slice(0, near).map((step) => (
                  <li key={step.day} id={`step-${step.day}`} className={picked === step.day ? "on" : undefined}>
                    <h3>{step.day === today ? `Now, before ${day(yearEnd)}` : `From ${day(step.day)}, when a new tax-free allowance starts`}</h3>
                    <p>{taxLine(step)}</p>
                    <Allowance step={step} />
                    <StepTable step={step} holdings={planned} />
                  </li>
                ))}
                {steps.length > near && (
                  <li>
                    <h3>Each April after that</h3>
                    <p>Make a fresh plan with a new statement, since prices and tax rules will have changed. As things stand, you would switch:</p>
                    {steps.slice(near).map((step) => (
                      <details key={step.day} id={`step-${step.day}`} className={picked === step.day ? "later on" : "later"} open={picked === step.day}>
                        <summary onClick={(e) => { e.preventDefault(); setPicked(picked === step.day ? null : step.day); }}>
                          {day(step.day)}: about {rupees(step.worth)}, {step.tax < 1 ? "no tax" : `${rupees(step.tax)} of tax`}
                        </summary>
                        <Allowance step={step} />
                        <StepTable step={step} holdings={planned} />
                      </details>
                    ))}
                  </li>
                )}
              </ol>
              <h3>How to switch</h3>
              <ul className="plain">
                <li>On the fund house's own site, choose Switch, then the same fund with its Direct plan and the same option.</li>
                <li>Enter the units shown here. The oldest units always go first, which is how the tax was worked out.</li>
                <li>There is no exit load between two plans of the same fund. The switch still counts as a sale, so it goes in your tax return.</li>
                <li>Commission pays for your distributor's advice. If you value it, weigh that against the amount above.</li>
              </ul>
              {at === "steps" && steps.length > 0 && (
                <div className="no-print over-time">
                  <h3>Your money over the years</h3>
                  <Journey path={plan.path} steps={steps} picked={picked} onPick={show} />
                  <p className="dim small">What you hold on each switch date, before the tax due when you sell. Pick a year to see its step.</p>
                </div>
              )}
            </section>
          </>
        )}
        {at === "funds" && (
        <section className="no-print">
          <h2>Everything on the statement</h2>
          <p className="sub">{planned.length} of {person.positions.length} {person.positions.length === 1 ? "holding is" : "holdings are"} in Regular plans this can plan for. Fund names open in a new tab.</p>
          <div className="scroll" style={{ marginTop: 16 }}>
            <table className="cards">
              <thead><tr><th>Fund</th><th>Plan</th><th className="num">Value</th><th className="num">Commission a year</th><th>Included?</th></tr></thead>
              <tbody>
                {person.positions.map((p) => (
                  <tr key={p.key}>
                    <td className="name">{p.fundId ? <Link to={`/funds/${p.fundId}`} target="_blank">{p.name}</Link> : p.name}</td>
                    <td data-label="Plan">
                      {p.plan === "regular" ? <><i className="dot regular" />Regular</> : p.plan === "direct" ? <><i className="dot direct" />Direct</> : <span className="dim">Unknown</span>}
                    </td>
                    <td className="num" data-label="Value">{p.value == null ? "Unknown" : rupees(p.value)}</td>
                    <td className="num" data-label="Commission a year">{p.plan === "direct" ? "None" : p.commission != null && p.value != null ? rupees(p.value * p.commission) : <span className="dim">Unknown</span>}</td>
                    <td data-label="Included?">{p.holding ? "Yes" : p.plan === "direct" && p.fundId ? "Already Direct" : <span className="dim">No. {p.why}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        )}
            {at === "funds" && plan && advice && steps.length > 0 && (
              <section className="no-print">
                <h2>Why these units?</h2>
                <p className="sub">
                  A fund house always sells your oldest units first, so each fund is a queue. Every block is one purchase: its width is what it is
                  worth, and the filled part is gain, which is what gets taxed. The planner takes from the front of whichever queue stops the most
                  commission for each rupee of gain.
                </p>
                <div className="key">
                  {steps.slice(0, 3).map((s, i) => (
                    <span key={s.day}><i className="block" style={{ background: `var(--step-${i + 1})` }} />{i === 2 ? "Later" : s.day === today ? "Switch now" : day(s.day)}</span>
                  ))}
                  <span><i className="block" style={{ background: "var(--regular)" }} />Stays in Regular</span>
                </div>
                <div className="queues">
                  {planned.map((p, h) => <Queue key={p.key} name={p.name} holding={p.holding!} cuts={plan.cuts[h]!} days={advice.days} order={order} />)}
                </div>
              </section>
            )}
        {at === "privacy" && <Sealed onClose={onClose} />}


        <p className="dim small">
          This is arithmetic on your own statement, not financial or tax advice. Growth is your assumption, and every fund is given the same.
          Tax uses {percent(TAX.long / 1.04, 1)} on long-term gains above ₹{count(TAX.allowance)} a year and {percent(TAX.short / 1.04)} on short-term gains, plus 4% cess, without surcharge.
          Budgets can change this. <Link to="/evidence">How the commission was measured</Link>
        </p>
      </div>
      </div>
    </>
  );
}
