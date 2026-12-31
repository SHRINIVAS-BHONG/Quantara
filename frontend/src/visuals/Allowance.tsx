import { count } from "../format";
import type { Step } from "../planner";
import { TAX } from "../tax";

/** In full: people know this limit as ₹1,25,000, and "₹1.3 lakh" would look like another rule. */
const exact = (amount: number) => `₹${count(amount)}`;

/** How much of one tax year's tax-free gains a step uses. The part left over is lost on 31 March. */
export function Allowance({ step }: { step: Step }) {
  const before = TAX.allowance - step.room;
  const left = step.room - step.filled;
  const parts = [
    { name: "Already used", value: before, className: "used" },
    { name: "Used by this switch", value: step.filled, className: "fill" },
    { name: "Left", value: left, className: "left" },
  ].filter((p) => p.value >= 1);
  const text = parts.map((p) => `${p.name}: ${exact(p.value)}`);
  return (
    <div className="allowance">
      <div className="meter" role="img" aria-label={`Of the ${exact(TAX.allowance)} that is tax-free this year. ${text.join(". ")}.`}>
        {parts.map((p) => <span key={p.name} className={p.className} style={{ flexGrow: p.value }} />)}
      </div>
      <div className="key">
        {parts.map((p) => <span key={p.name}><i className={p.className} />{p.name} <strong>{exact(p.value)}</strong></span>)}
        {step.gain - step.filled >= 1 && <span>Taxed <strong>{exact(step.gain - step.filled)}</strong></span>}
      </div>
    </div>
  );
}
