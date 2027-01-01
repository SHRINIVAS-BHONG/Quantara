/** The arithmetic behind "what does this cost me". Runs in the browser, so amounts stay there. */

export interface Holding {
  id: number;
  plan: "regular" | "direct";
  value: number;
  monthly: number;
}

/** Value after some years of a sum invested today plus a payment at the start of each month. */
export function futureValue(value: number, monthly: number, yearly: number, years: number): number {
  const rate = (1 + yearly) ** (1 / 12) - 1;
  const months = years * 12;
  const payments = Math.abs(rate) < 1e-12 ? monthly * months : (monthly * ((1 + rate) ** months - 1) * (1 + rate)) / rate;
  return value * (1 + yearly) ** years + payments;
}

/** What the Regular plan's commission takes, against the Direct plan of the same fund. */
export function commissionCost(holding: Holding, commission: number, growth: number, years: number) {
  if (holding.plan === "direct") return { thisYear: 0, total: 0 };
  const after = (1 + growth) * (1 - commission) - 1;
  return {
    // Roughly half of this year's payments are invested for the average month.
    thisYear: (holding.value + holding.monthly * 6) * commission,
    total:
      futureValue(holding.value, holding.monthly, growth, years) -
      futureValue(holding.value, holding.monthly, after, years),
  };
}

const KEY = "quantara.holdings";

export function load(storage: Pick<Storage, "getItem"> = localStorage): Holding[] {
  try {
    const saved: unknown = JSON.parse(storage.getItem(KEY) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter(
      (h): h is Holding =>
        Number.isInteger(h?.id) && ["regular", "direct"].includes(h.plan) && h.value >= 0 && h.monthly >= 0,
    );
  } catch {
    return [];
  }
}

/** Adds a fund to what the cost page will show, unless it is there already. */
export function addHolding(id: number): void {
  const held = load();
  if (!held.some((h) => h.id === id)) save([...held, { id, plan: "regular", value: 0, monthly: 5000 }]);
}

export function save(holdings: Holding[], storage: Pick<Storage, "setItem"> = localStorage) {
  try {
    storage.setItem(KEY, JSON.stringify(holdings));
  } catch {
    // Private browsing can refuse storage. The page still works, it just will not remember.
  }
}
