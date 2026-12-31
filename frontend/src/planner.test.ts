// @vitest-environment node
import { expect, test } from "vitest";
import cases from "./planner.cases.json";
import { advise as choices, dates, taxOf, type Holding, type Kind, type Options } from "./planner";
import { TAX, isLocked, isLong, plusYears, taxDue, taxYear } from "./tax";

/** With the suggested plan, or the one asked for. */
function advise(holdings: Holding[], options: Options, kind?: Kind) {
  const advice = choices(holdings, options);
  return { ...advice, plan: (advice.choices.find((c) => c.kind === kind) ?? advice.choices.find((c) => c.kind === advice.pick))! };
}

type Case = Options & { holdings: Holding[]; answer: { stay: number; best: number } };

test("plans come within a hair of the exact best, and never claim more", () => {
  let [found, possible, close, counted] = [0, 0, 0, 0];
  for (const c of cases as Case[]) {
    const { stay, choices: made } = advise(c.holdings, c);
    const plan = made.reduce((a, b) => (b.final > a.final ? b : a));
    expect(Math.abs(stay - c.answer.stay)).toBeLessThan(0.02);
    expect(plan.final).toBeLessThan(c.answer.best + 0.02);
    const benefit = c.answer.best - c.answer.stay;
    if (c.answer.best - plan.final <= Math.max(1, 0.01 * benefit)) close++;
    counted++;
    found += plan.final - stay;
    possible += benefit;
  }
  expect(counted).toBe(200);
  expect(found / possible).toBeGreaterThan(0.995);
  expect(close / counted).toBeGreaterThan(0.9);
});

const old = (units: number, cost: number) => ({ date: "2019-06-03", units, cost });
const holding = (patch: Partial<Holding> = {}): Holding => ({ price: 100, commission: 0.0124, lockIn: false, lots: [old(10_000, 500_000)], ...patch });
const options = { today: "2026-12-31", years: 10, growth: 0.1, allowanceUsed: 0 };

test("the plan's own steps account for its tax, its units and its final value", () => {
  const { plan, end } = advise([holding()], options, "best");
  expect(end).toBe("2036-12-31");
  let [units, wealth, gain] = [0, 0, 0];
  for (const step of plan.steps) {
    const years = (Date.parse(step.day) - Date.parse(options.today)) / 86_400_000 / 365.25;
    const left = (Date.parse(end) - Date.parse(step.day)) / 86_400_000 / 365.25;
    const [move] = step.moves;
    units += move!.units;
    expect(move!.worth).toBeCloseTo(move!.units * 100 * (1.1 * (1 - 0.0124)) ** years, 4);
    expect(step.tax).toBeCloseTo(Math.max(0, move!.worth - move!.units * 50 - 125_000) * 0.13, 4);
    wealth += (step.worth - step.tax) * 1.1 ** left;
    gain += (step.worth - step.tax) * (1.1 ** left - 1);
  }
  expect(units).toBeCloseTo(10_000, 6);
  expect(plan.final).toBeCloseTo(wealth - 0.13 * (gain - 125_000), 2);
});

test("a gain inside the allowance goes at once, and a small extra is not worth waiting for", () => {
  const free = advise([holding({ lots: [old(1000, 50_000)] })], options);
  expect(free.plan.steps).toHaveLength(1);
  expect(free.plan.steps[0]!.tax).toBe(0);
  expect(free.choices.map((c) => [c.kind, c.aheadAfter])).toEqual([["all", 1]]);
  // ₹5,000 over the allowance costs ₹650 now. A second step in April is not worth that.
  const nearly = advise([holding({ lots: [old(2600, 130_000)] })], options);
  expect(nearly.plan.steps).toHaveLength(1);
  expect(nearly.plan.steps[0]!.tax).toBeCloseTo(650, 6);
});

test("gains already taken shrink today's allowance, not next year's", () => {
  const { plan } = advise([holding({ commission: 0.002 })], { ...options, years: 4, allowanceUsed: 125_000 });
  expect(plan.steps[0]!.day).toBe("2027-04-01");
  expect(plan.steps[0]!.gain).toBeCloseTo(125_000, 4);
});

test("locked ELSS units wait three years, and block nothing older", () => {
  const lots = [old(100, 5000), { date: "2025-05-05", units: 100, cost: 9000 }];
  const { plan } = advise([holding({ lockIn: true, lots })], options);
  expect(plan.steps.map((s) => [s.day, Math.round(s.moves[0]!.units)])).toEqual([["2026-12-31", 100], ["2029-04-01", 100]]);
});

test("the choices run from no tax to all at once, and the best one keeps the most", () => {
  const { choices: made, stay } = advise([holding({ lots: [old(30_000, 1_500_000)] })], options);
  expect(made.map((c) => c.kind)).toEqual(["free", "best", "all"]);
  const [free, best, all] = made;
  expect(taxOf(free!)).toBe(0);
  expect(taxOf(all!)).toBeCloseTo((1_500_000 - 125_000) * 0.13, 4);
  expect(best!.final).toBeGreaterThanOrEqual(all!.final);
  expect(all!.final).toBeGreaterThan(free!.final);
  expect(free!.final).toBeGreaterThan(stay);
});

test("paying tax is only suggested when it clearly pays for itself", () => {
  const large = (commission: number) => advise([holding({ commission, lots: [old(30_000, 1_500_000)] })], options);
  const dear = large(0.0124);
  expect(taxOf(dear.plan)).toBeGreaterThan(50_000);
  const cheap = large(0.005);
  expect(cheap.pick).toBe("free");
  const most = Math.max(...cheap.choices.map((c) => c.final));
  expect(most).toBeGreaterThan(cheap.plan.final); // Tax would earn a little more. Not enough.
});

test("dates and tax follow the Indian tax year", () => {
  expect(dates("2026-12-31", 2)).toEqual({ days: ["2026-12-31", "2027-04-01"], end: "2028-12-31" });
  expect(dates("2027-02-01", 1)).toEqual({ days: ["2027-02-01"], end: "2028-02-01" });
  expect([taxYear("2027-03-31"), taxYear("2027-04-01")]).toEqual([2026, 2027]);
  expect(plusYears("2024-02-29", 1)).toBe("2025-02-28");
  expect([isLong("2025-12-31", "2026-12-31"), isLong("2025-12-30", "2026-12-31")]).toEqual([false, true]);
  expect([isLocked("2024-01-01", "2027-01-01"), isLocked("2024-01-01", "2027-01-02")]).toEqual([true, false]);
  expect(taxDue(200_000, 0, TAX.allowance)).toBeCloseTo(9750, 6);
  expect(taxDue(200_000, -50_000, TAX.allowance)).toBeCloseTo(3250, 6);
  expect(taxDue(-50_000, 10_000, TAX.allowance)).toBeCloseTo(2080, 6);
});

test("the pictures drawn from a plan agree with the plan", () => {
  for (const c of (cases as Case[]).slice(0, 40)) {
    const advice = choices(c.holdings, c);
    const now = c.holdings.reduce((sum, h) => sum + h.price * h.lots.reduce((n, lot) => n + lot.units, 0), 0);
    for (const made of advice.choices) {
      // Ahead in the last year is the headline benefit.
      expect(made.ahead).toHaveLength(c.years);
      expect(made.ahead.at(-1)).toBeCloseTo(made.final - advice.stay, 2);
      if (made.aheadAfter != null) expect(Math.min(...made.ahead.slice(made.aheadAfter - 1))).toBeGreaterThan(0);
      if (made.aheadAfter != null && made.aheadAfter > 1) expect(made.ahead[made.aheadAfter - 2]).toBeLessThanOrEqual(0);
      // Nothing appears or vanishes on the first day except tax.
      const [first] = made.path;
      const paid = made.steps[0]?.day === c.today ? made.steps[0].tax : 0;
      expect(first!.regular + first!.direct + paid).toBeCloseTo(now, 2);
      expect(made.path.map((x) => x.day)).toEqual([...advice.days, advice.end]);
      for (const step of made.steps) {
        expect(step.filled).toBeLessThanOrEqual(step.room);
        if (step.tax > 1) expect(step.filled).toBeLessThanOrEqual(step.gain + 0.01);
      }
    }
  }
});

test("being ahead early is judged on the same money, taken out sooner", () => {
  const { plan } = advise([holding()], { ...options, years: 6 }, "all");
  const short = advise([holding()], { ...options, years: 2 }, "all");
  expect(plan.ahead[1]).toBeCloseTo(short.plan.final - short.stay, 4);
});
