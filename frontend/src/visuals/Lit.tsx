import { count } from "../format";

/** A field of funds in which only the proven ones are lit. */
export function Lit({ total, lit, plan }: { total: number; lit: number; plan: "direct" | "regular" }) {
  const name = plan === "direct" ? "Direct" : "Regular";
  return (
    <figure className="lit">
      <figcaption><strong>{count(lit)} of {count(total)}</strong> {name} plans beat their index mix by more than luck</figcaption>
      <div role="img" aria-label={`${count(total)} dots, ${count(lit)} of them lit.`}>
        {Array.from({ length: total }, (_, i) => <i key={i} className={i < lit ? plan : undefined} />)}
      </div>
    </figure>
  );
}
