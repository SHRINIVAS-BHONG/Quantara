/** Turns a statement into holdings the planner can use, or says plainly why one cannot be planned. */
import type { PlannedFund } from "./api";
import type { Holding, Lot } from "./planner";
import type { Scheme, Statement } from "./statement";
import { TAX, isLong, taxYear } from "./tax";

export interface Position {
  key: string;
  name: string;
  folio: string;
  fundId: number | null;
  plan: "regular" | "direct" | null;
  units: number;
  value: number | null;
  /** Monthly instalments seen in the last month of the statement. */
  sip: number;
  commission: number | null;
  holding: Holding | null;
  /** Why this holding is left out of the plan. */
  why: string | null;
}

export interface Person {
  id: string;
  name: string;
  positions: Position[];
  /** Long-term gains the statement shows were already taken this tax year. */
  allowanceUsed: number;
}

interface Sale {
  date: string;
  bought: string;
  units: number;
  cost: number;
  proceeds: number;
}

const REVERSED = /revers|reject|dishono|insufficient|not\s+received/i;
const CARRIED = /merge|consolidat|transmission|gift(?!\s+(?:fund|plan))|segregat|transform/i;
const SIP = /\bsip\b|systematic(?!\s+(?:transfer|withdraw))|instal+ment/i;

export function replay(scheme: Scheme): { lots: Lot[]; sales: Sale[]; why: string | null } {
  const lots: (Lot & { odd?: boolean })[] = [];
  const sales: Sale[] = [];
  let odd = false;
  for (const { date, text, amount, units } of scheme.rows) {
    if (units == null) {
      const last = lots.at(-1);
      if (/stamp/i.test(text) && amount && last?.date === date) last.cost += amount; // Part of the cost for tax.
    } else if (units > 0) {
      const known = amount != null || /bonus/i.test(text);
      lots.push({ date, units, cost: Math.abs(amount ?? 0), odd: !known || CARRIED.test(text) || REVERSED.test(text) });
    } else if (REVERSED.test(text)) {
      // A payment that failed takes back the units it bought, not the oldest ones.
      const at = lots.findLastIndex((lot) => Math.abs(lot.units + units) < 0.002);
      if (at < 0) odd = true;
      else lots.splice(at, 1);
    } else {
      let left = -units;
      while (left > 0.0005 && lots.length) {
        const lot = lots[0]!;
        const share = Math.min(1, left / lot.units);
        const [sold, cost] = [lot.units * share, lot.cost * share];
        sales.push({ date, bought: lot.date, units: sold, cost, proceeds: (Math.abs(amount ?? 0) * sold) / -units });
        lot.units -= sold;
        lot.cost -= cost;
        left -= sold;
        if (lot.units < 0.0005) lots.shift();
      }
    }
  }
  const held = lots.reduce((sum, lot) => sum + lot.units, 0);
  const why =
    scheme.opening > 0.0005
      ? "The statement starts after your first purchase. Ask for one that goes back to the beginning."
      : !scheme.addsUp || Math.abs(held - scheme.closing) > 0.02
        ? "The units on the statement do not add up, so its tax cannot be worked out."
        : odd || lots.some((lot) => lot.odd)
          ? "Some units came from a merged fund, a gift or an inheritance. Their first cost is not on the statement."
          : null;
  return { lots: lots.map(({ odd: _, ...lot }) => lot), sales, why };
}

/** What is still being paid in every month. A month cut short by the statement's end is not trusted alone. */
function monthlySip(scheme: Scheme, to: string): number {
  const months = new Map<string, number>();
  const paid = scheme.rows.filter((r) => r.units != null && r.units > 0 && SIP.test(r.text));
  for (const r of paid) months.set(r.date.slice(0, 7), (months.get(r.date.slice(0, 7)) ?? 0) + (r.amount ?? 0));
  const last = paid.at(-1)?.date;
  if (!last || Date.parse(to) - Date.parse(last) > 35 * 86_400_000) return 0;
  return Math.max(...[...months.values()].slice(-2));
}

function position(scheme: Scheme, fund: PlannedFund | undefined, to: string): { position: Position; sales: Sale[] } {
  const plan = fund?.plans.find((p) => p.isin === scheme.isin);
  const { lots, sales, why } = replay(scheme);
  const newer = plan && (!scheme.pricedOn || plan.priced_on > scheme.pricedOn);
  const price = newer ? plan.price : scheme.price;
  const reason = !fund || !plan
    ? "Not an open Indian equity fund. This plan covers only those."
    : !fund.taxed_as_equity
      ? "It invests abroad, so different tax rules apply."
      : plan.plan === "regular" && fund.commission == null
        ? "There is no Direct plan to compare with yet, or it is less than a year old."
        : why;
  return {
    sales: fund?.taxed_as_equity ? sales : [],
    position: {
      key: `${scheme.folio} ${scheme.isin ?? scheme.name}`,
      name: fund?.name ?? scheme.name,
      folio: scheme.folio,
      fundId: fund?.fund_id ?? null,
      plan: plan?.plan ?? null,
      units: scheme.closing,
      value: price == null ? null : scheme.closing * price,
      sip: monthlySip(scheme, to),
      commission: fund?.commission ?? null,
      why: reason,
      holding:
        reason || price == null || plan!.plan === "direct"
          ? null
          : {
              price,
              commission: fund!.commission!,
              lockIn: fund!.category.startsWith("ELSS"),
              lots: lots.map((lot) => (lot.date < TAX.revaluedBefore ? { ...lot, price2018: plan!.price_2018 } : lot)),
            },
    },
  };
}

/** Everyone on the statement with units left, since each person has their own tax-free allowance. */
export function peopleOn(statement: Statement, funds: PlannedFund[], today: string): Person[] {
  const byIsin = new Map(funds.flatMap((f) => f.plans.map((p) => [p.isin, f] as const)));
  const people = new Map<string, Person>();
  for (const scheme of statement.schemes) {
    const id = scheme.owner || scheme.holder;
    const person = people.get(id) ?? { id, name: scheme.holder, positions: [], allowanceUsed: 0 };
    person.name ||= scheme.holder;
    people.set(id, person);
    const fund = scheme.isin ? byIsin.get(scheme.isin) : undefined;
    const { position: held, sales } = position(scheme, fund, statement.to);
    const price2018 = fund?.plans.find((p) => p.isin === scheme.isin)?.price_2018 ?? 0;
    for (const s of sales) {
      if (taxYear(s.date) !== taxYear(today) || !isLong(s.bought, s.date)) continue;
      const floor = s.bought < TAX.revaluedBefore ? Math.min(s.units * price2018, s.proceeds) : 0;
      person.allowanceUsed += s.proceeds - Math.max(s.cost, floor);
    }
    if (scheme.closing > 0.0005 || !scheme.addsUp) person.positions.push(held);
  }
  for (const person of people.values()) person.allowanceUsed = Math.max(0, Math.round(person.allowanceUsed));
  return [...people.values()].filter((p) => p.positions.length);
}
