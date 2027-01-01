import { useContext } from "react";
import { Link } from "react-router";
import { useApi, type Summary } from "../api";
import { count, percent } from "../format";
import { NextStep, useTitle } from "../guide";
import { PlanOpen } from "../kept";
import { TAX } from "../tax";
import { Hero, Load } from "../ui";
import { Twin } from "../visuals/Twin";

export function Home() {
  const open = useContext(PlanOpen);
  useTitle("Switch to Direct plans with the least tax");
  const summary = useApi<Summary>("/api/summary");
  return (
    <>
      <Hero field="regular">
        <div className="opening">
          <div>
            <h1>Your mutual fund has a cheaper twin</h1>
            <p className="lede">
              Most funds come in two versions. The Regular plan pays a yearly commission to whoever sold it to you. The
              Direct plan is the same fund without it. See what yours costs you, and how to move across with the least tax.
            </p>
            <div className="actions start">
              {open
                ? <Link className="button" to="/plan">Back to my plan</Link>
                : <><Link className="button" to="/estimate">Check my cost</Link><Link className="button ghost" to="/plan?example">See an example plan</Link></>}
            </div>
            {!open && <p className="small">Free, with no sign-up. Have your statement already? <Link to="/plan">Make my plan</Link></p>}
          </div>
          <Twin />
        </div>
      </Hero>
      <div className="shell stack">
        <section>
          <h2>How it works</h2>
          <ol className="how">
            <li>
              <div>
                <h3>See the cost</h3>
                <p>Type in the funds you own. You see what commission takes from them over the years.</p>
              </div>
              <p className="dim"><strong>You need</strong> fund names and rough amounts</p>
              <Link to="/estimate">Check my cost</Link>
            </li>
            <li>
              <div>
                <h3>Open your statement</h3>
                <p>It shows every purchase, which is what the tax depends on. It is read on your device and never uploaded.</p>
              </div>
              <p className="dim"><strong>You need</strong> a free PDF that CAMS or KFintech emails you</p>
              <Link to="/plan">Make my plan</Link>
            </li>
            <li>
              <div>
                <h3>Follow your plan</h3>
                <p>You get the units to switch, the dates, and the tax. You make each switch yourself on the fund house's site.</p>
              </div>
              <p className="dim"><strong>You need</strong> your login at each fund house</p>
              {!open && <Link to="/plan?example">See an example plan</Link>}
            </li>
          </ol>
        </section>

        <section>
          <h2>Which one do you have?</h2>
          <p className="sub">Look at the fund's name in your app or on your statement.</p>
          <table className="cards versus">
            <thead><tr><td /><th><i className="dot regular" />Regular plan</th><th><i className="dot direct" />Direct plan</th></tr></thead>
            <tbody>
              <tr><th scope="row">The name says</th><td data-label="Regular">Regular, or neither word</td><td data-label="Direct">Direct</td></tr>
              <tr><th scope="row">Usually bought from</th><td data-label="Regular">A bank, an agent or an adviser paid by commission</td><td data-label="Direct">The fund house, or an app that offers Direct plans</td></tr>
              <tr><th scope="row">Shares and manager</th><td data-label="Regular">The same</td><td data-label="Direct">The same</td></tr>
              <tr><th scope="row">Yearly commission</th><td data-label="Regular">{summary.data ? `About ${percent(summary.data.commission.median, 2)} of everything you hold` : "Yes"}</td><td data-label="Direct">None</td></tr>
            </tbody>
          </table>
        </section>

        <Load state={summary}>
          {(s) => (
            <section>
              <h2>Is the difference real?</h2>
              <dl className="facts">
                <div>
                  <dd>{count(s.commission.n_funds - s.commission.n_regular_cheaper)} of {count(s.commission.n_funds)}</dd>
                  <dt>funds where the Regular plan returned less than its Direct twin</dt>
                </div>
                <div>
                  <dd>{percent(s.commission.median, 2)}</dd>
                  <dt>typical commission, taken every year from everything you hold</dt>
                </div>
                <div>
                  <dd>{count(s.plans.regular.ahead)} of {count(s.plans.regular.judged)}</dd>
                  <dt>Regular plans shown to earn it back by beating a mix of index funds</dt>
                </div>
              </dl>
              <p><Link to="/evidence">See how each of these was tested</Link></p>
            </section>
          )}
        </Load>

        <section>
          <h2>Before you start</h2>
          <div className="questions">
            <details>
              <summary>Is it safe to open my statement here?</summary>
              <p>It is read inside your browser tab. Just before it is opened, the tab cuts itself off from the internet, and the page gives you a button to test that. Nobody receives your statement, including us.</p>
            </details>
            <details>
              <summary>Why not switch everything today?</summary>
              <p>Moving to Direct counts as selling and buying again, so gains can be taxed. Long-term gains up to ₹{count(TAX.allowance)} a year are tax-free, so spreading the switch over several years often costs nothing.</p>
            </details>
            <details>
              <summary>What do I give up?</summary>
              <p>Commission pays for your distributor's help. In a Direct plan you make your own choices. If that help is worth more to you than the cost you see here, staying is reasonable.</p>
            </details>
            <details>
              <summary>Which funds are covered?</summary>
              <p>Open Indian equity funds. Debt, liquid and other funds on your statement are listed, but they are left out of the plan.</p>
            </details>
          </div>
        </section>

        {!open && (
          <NextStep title="Start with the cost" to="/estimate" action="Check my cost" or={{ to: "/funds", action: "Look up a fund" }}>
            Add one fund and a rough amount. Nothing you type leaves your browser.
          </NextStep>
        )}
      </div>
    </>
  );
}
