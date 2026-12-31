/**
 * Works out which Regular plan units to switch to Direct, and when, to end with the most after tax.
 *
 * Switching stops the commission but counts as a sale, so gains above the yearly allowance are taxed
 * now instead of later. Waiting for the next allowance avoids that tax but pays commission meanwhile.
 * Units leave a folio oldest first, so nobody can pick only the ones with small gains.
 *
 * tests/planner_reference.py solves small portfolios exactly. The planner is graded against it.
 */
import { TAX, isLocked, isLong, plusYears, taxDue, taxYear, yearsBetween } from "./tax";

export interface Lot {
  date: string;
  units: number;
  cost: number;
  /** Price on 31 January 2018, for units bought before then. */
  price2018?: number | null;
}

export interface Holding {
  price: number;
  /** Yearly cost of the Regular plan. 0.01 is 1%. */
  commission: number;
  lockIn: boolean;
  /** Oldest first. */
  lots: Lot[];
}

export interface Options {
  today: string;
  /** Everything is sold after this many years. */
  years: number;
  /** Yearly growth of a Direct plan. */
  growth: number;
  /** Long-term gains already taken in this tax year. */
  allowanceUsed: number;
}

/** Running totals over a holding's lots, on one date: `worth[3]` is the value of the first three. */
interface Totals {
  worth: number[];
  long: number[];
  short: number[];
  /** Tax on the gains if there were no allowance. */
  tax: number[];
}

interface Problem {
  holdings: Holding[];
  days: string[];
  end: string;
  /** How much a rupee in Direct grows between each date and the end. */
  grown: number[];
  allowance: number[];
  /** Per holding, per date. The last date is the end, when everything is sold. */
  totals: Totals[][];
  /** Per holding, per date: how many lots are out of their lock-in. */
  unlocked: number[][];
}

/** Per holding, per date: how many lots have been switched by then. 2.5 is two and a half lots. */
export type Cuts = number[][];

export interface Move {
  holding: number;
  units: number;
  worth: number;
  gain: number;
}

export interface Step {
  day: string;
  moves: Move[];
  worth: number;
  gain: number;
  tax: number;
  /** Tax-free room left on that day, and how much of it these gains fill. */
  room: number;
  filled: number;
}

export interface Plan {
  steps: Step[];
  /** What is left at the end after all tax. */
  final: number;
}

/** What is held in each plan on one date, after that day's switch. */
export interface Point {
  day: string;
  regular: number;
  direct: number;
}

/** `free`: only what the allowance covers. `best`: the most money at the end. `all`: everything at once. */
export type Kind = "free" | "best" | "all";

export interface Choice extends Plan {
  kind: Kind;
  /** Years after which this is ahead of staying, whenever the money is then taken out. */
  aheadAfter: number | null;
  /** How far ahead of staying, after all tax, if everything is sold after 1, 2, 3... years. */
  ahead: number[];
  /** Every switch date and the end. */
  path: Point[];
  /** Per holding, per date: how many purchases have been switched by then, oldest first. */
  cuts: Cuts;
}

export interface Advice {
  /** The dates on which switching is considered. */
  days: string[];
  /** When everything is sold. */
  end: string;
  /** What is left after all tax if nothing is switched. */
  stay: number;
  /** Plans that really differ, the one paying least tax first. */
  choices: Choice[];
  /** The one to suggest. */
  pick: Kind;
}

/**
 * When more tax or more steps are worth it. Tax now is certain and growth is not, so each extra rupee
 * of tax has to leave at least half a rupee more at the end. Differences too small to notice, in
 * rupees or as a share of the benefit, never justify a longer plan or a second round of switching.
 */
const WORTH_IT = { perTax: 0.5, rupees: 1000, share: 0.02 };

/** Today, then the first day of every tax year before the one in which everything is sold. */
export function dates(today: string, years: number): { days: string[]; end: string } {
  const end = plusYears(today, years);
  const days = [today];
  for (let y = taxYear(today) + 1; y < taxYear(end); y++) days.push(`${y}-04-01`);
  return { days, end };
}

/** What a purchase counts as having cost, for tax, when sold at `price`. */
export function costOf(lot: Lot, price: number): number {
  const old = lot.date < TAX.revaluedBefore && lot.price2018;
  return Math.max(lot.cost, old ? lot.units * Math.min(old, price) : 0);
}

/** A holding's totals some years from today. Without a day it is the final sale, when everything is long-term. */
function totalsAfter(h: Holding, growth: number, years: number, day?: string): Totals {
  const price = h.price * ((1 + growth) * (1 - h.commission)) ** years;
  const sums: Totals = { worth: [0], long: [0], short: [0], tax: [0] };
  h.lots.forEach((lot, i) => {
    const worth = lot.units * price;
    const gain = worth - costOf(lot, price);
    const long = !day || isLong(lot.date, day);
    sums.worth.push(sums.worth[i]! + worth);
    sums.long.push(sums.long[i]! + (long ? gain : 0));
    sums.short.push(sums.short[i]! + (long ? 0 : gain));
    sums.tax.push(sums.tax[i]! + gain * (long ? TAX.long : TAX.short));
  });
  return sums;
}

/** With `longer`, the same problem over fewer years: only the final sale has to be worked out again. */
function set(holdings: Holding[], o: Options, longer?: Problem): Problem {
  const { days, end } = dates(o.today, o.years);
  const at = [...days, end].map((d) => yearsBetween(o.today, d));
  const horizon = at[at.length - 1]!;
  return {
    holdings,
    days,
    end,
    grown: at.slice(0, -1).map((y) => (1 + o.growth) ** (horizon - y)),
    allowance: days.map((_, t) => Math.max(0, TAX.allowance - (t ? 0 : o.allowanceUsed))),
    totals: holdings.map((h, i) =>
      at.map((y, t) => (longer && t < days.length ? longer.totals[i]![t]! : totalsAfter(h, o.growth, y, days[t]))),
    ),
    unlocked:
      longer?.unlocked ??
      holdings.map((h) =>
        days.map((day) => {
          const locked = h.lockIn ? h.lots.findIndex((lot) => isLocked(lot.date, day)) : -1;
          return locked < 0 ? h.lots.length : locked;
        }),
      ),
  };
}

function upTo(sums: number[], cut: number): number {
  const i = Math.min(Math.floor(cut), sums.length - 1);
  return i === sums.length - 1 ? sums[i]! : sums[i]! + (sums[i + 1]! - sums[i]!) * (cut - i);
}

function moved(p: Problem, cuts: Cuts, t: number, what: keyof Totals): number {
  let sum = 0;
  for (let h = 0; h < cuts.length; h++) {
    const sums = p.totals[h]![t]![what];
    sum += upTo(sums, cuts[h]![t]!) - (t ? upTo(sums, cuts[h]![t - 1]!) : 0);
  }
  return sum;
}

/** Wealth at the end after all tax. Tax on the way is paid out of the investment. */
function final(p: Problem, cuts: Cuts): number {
  let wealth = 0;
  let gain = 0;
  const last = p.days.length;
  for (let t = 0; t < last; t++) {
    const worth = moved(p, cuts, t, "worth");
    if (!worth) continue;
    const invested = worth - taxDue(moved(p, cuts, t, "long"), moved(p, cuts, t, "short"), p.allowance[t]!);
    wealth += invested * p.grown[t]!;
    gain += invested * (p.grown[t]! - 1);
  }
  for (let h = 0; h < cuts.length; h++) {
    const { worth, long } = p.totals[h]![last]!;
    const switched = cuts[h]![last - 1]!;
    wealth += worth[worth.length - 1]! - upTo(worth, switched);
    gain += long[long.length - 1]! - upTo(long, switched);
  }
  return wealth - taxDue(gain, 0, TAX.allowance);
}

interface Run {
  h: number;
  to: number;
  tax: number;
  /** Commission saved a year for each rupee of tax. */
  score: number;
}

/**
 * The leading run of a holding's remaining lots that stops the most commission per rupee of tax.
 * Units leave oldest first, so the choice is only ever how far to go.
 */
function bestRun(p: Problem, h: number, t: number, from: number, shortToo: boolean): Run {
  const { worth, short, tax } = p.totals[h]![t]!;
  const { commission } = p.holdings[h]!;
  const [worthThen, taxThen] = [upTo(worth, from), upTo(tax, from)];
  const best = { h, to: from, tax: 0, score: 0 };
  for (let to = Math.floor(from) + 1; to <= p.unlocked[h]![t]!; to++) {
    if (!shortToo && short[to] !== 0) break;
    const cost = tax[to]! - taxThen;
    const score = cost > 0 ? ((worth[to]! - worthThen) * commission) / cost : Infinity;
    if (score >= best.score) [best.to, best.tax, best.score] = [to, cost, score];
  }
  return best;
}

/** Switches the best runs first, up to `limit` rupees of tax before any allowance. */
function take(p: Problem, t: number, done: number[], limit: number, shortToo: boolean): void {
  const runs = done.map((from, h) => bestRun(p, h, t, from, shortToo));
  for (;;) {
    const run = runs.reduce((a, b) => (b.score > a.score ? b : a));
    if (run.score === 0) return;
    if (run.tax <= limit) {
      limit -= run.tax;
      done[run.h] = run.to;
      runs[run.h] = bestRun(p, run.h, t, run.to, shortToo);
      continue;
    }
    // Only part of this run fits. Walk through its lots to where the limit is reached.
    const { tax } = p.totals[run.h]![t]!;
    let at = done[run.h]!;
    while (at < run.to) {
      const next = Math.floor(at) + 1;
      const cost = tax[next]! - upTo(tax, at);
      if (cost > limit) {
        at += (limit / cost) * (next - at);
        break;
      }
      limit -= cost;
      at = next;
    }
    done[run.h] = at;
    return;
  }
}

/**
 * Follows a tax budget for each date. Whatever the allowance still makes free is always switched.
 * Dates before `start` are copied from `known`, since a later budget cannot change them.
 */
function follow(p: Problem, budgets: number[], start = 0, known: Cuts = []): Cuts {
  const cuts: Cuts = p.holdings.map((_, h) => (start ? known[h]!.slice(0, start) : []));
  let done = cuts.map((c) => c[start - 1] ?? 0);
  for (let t = start; t < p.days.length; t++) {
    const before = done;
    done = [...before];
    const gained = () =>
      done.reduce((sum, to, h) => sum + upTo(p.totals[h]![t]!.long, to) - upTo(p.totals[h]![t]!.long, before[h]!), 0);
    if (budgets[t]) take(p, t, done, budgets[t]!, true);
    take(p, t, done, Math.max(0, TAX.long * (p.allowance[t]! - gained())), false);
    done.forEach((to, h) => cuts[h]!.push(to));
  }
  return cuts;
}

/** Finds how much tax is worth paying on each date, one date at a time until nothing improves. */
function search(p: Problem): Cuts {
  const budgets = p.days.map(() => 0);
  let value = final(p, follow(p, budgets));
  for (let round = 0; round < 4; round++) {
    const before = value;
    p.days.forEach((_, t) => {
      const known = follow(p, budgets);
      const most = p.totals.reduce((sum, h, i) => sum + Math.max(0, h[t]!.tax[p.unlocked[i]![t]!]!), 0);
      let best = budgets[t]!;
      const consider = (budget: number) => {
        budgets[t] = Math.min(Math.max(budget, 0), most);
        const got = final(p, follow(p, budgets, t, known));
        if (got > value) [value, best] = [got, budgets[t]!];
      };
      consider(0);
      for (let width = most / 12; width > Math.max(1, most / 5000); width /= 4) {
        const middle = width === most / 12 ? most / 2 : best;
        for (let i = -6; i <= 6; i++) consider(middle + i * width);
      }
      budgets[t] = best;
    });
    if (value - before < 1) break;
  }
  return follow(p, budgets);
}

function describe(p: Problem, cuts: Cuts): Plan {
  const steps: Step[] = [];
  p.days.forEach((day, t) => {
    const moves: Move[] = [];
    p.holdings.forEach((holding, h) => {
      const [from, to] = [t ? cuts[h]![t - 1]! : 0, cuts[h]![t]!];
      if (to - from < 1e-9) return;
      const { worth, long, short } = p.totals[h]![t]!;
      const price = worth[1]! / holding.lots[0]!.units;
      const value = upTo(worth, to) - upTo(worth, from);
      const gain = upTo(long, to) - upTo(long, from) + upTo(short, to) - upTo(short, from);
      moves.push({ holding: h, units: value / price, worth: value, gain });
    });
    if (!moves.length) return;
    const [long, short, room] = [moved(p, cuts, t, "long"), moved(p, cuts, t, "short"), p.allowance[t]!];
    const due = taxDue(long, short, room);
    const tax = due < 0.01 ? 0 : due; // Rounding, when a gain exactly fills the allowance.
    const sum = (key: "worth" | "gain") => moves.reduce((total, m) => total + m[key], 0);
    steps.push({ day, moves, worth: sum("worth"), gain: sum("gain"), tax, room, filled: Math.min(room, Math.max(0, long + Math.min(0, short))) });
  });
  return { steps, final: final(p, cuts) };
}

/** What is in each plan on every date, before the tax due when it is all sold. */
function pathOf(p: Problem, cuts: Cuts, steps: Step[]): Point[] {
  return [...p.days, p.end].map((day, t) => {
    let regular = 0;
    cuts.forEach((cut, h) => {
      const { worth } = p.totals[h]![t]!;
      regular += worth[worth.length - 1]! - upTo(worth, cut[Math.min(t, p.days.length - 1)]!);
    });
    const direct = steps
      .filter((step) => step.day <= day)
      .reduce((sum, step) => sum + ((step.worth - step.tax) * p.grown[p.days.indexOf(step.day)]!) / (p.grown[t] ?? 1), 0);
    return { day, regular: Math.max(0, regular), direct };
  });
}

export function advise(holdings: Holding[], options: Options): Advice {
  const p = set(holdings, options);
  const nothing = holdings.map(() => p.days.map(() => 0));
  const stay = final(p, nothing);

  /** The same plan, if the money were needed sooner. Steps that would come later never happen. */
  const cutShort = Array.from({ length: options.years }, (_, i) => {
    const sooner = set(holdings, { ...options, years: i + 1 }, p);
    const end = (cuts: Cuts) => final(sooner, cuts.map((c) => c.slice(0, sooner.days.length)));
    return { end, stay: end(nothing) };
  });
  const choice = (kind: Kind, cuts: Cuts): Choice => {
    const plan = describe(p, cuts);
    const ahead = cutShort.map((sooner) => sooner.end(cuts) - sooner.stay);
    const lastBehind = ahead.findLastIndex((amount) => amount <= 0);
    const aheadAfter = lastBehind === ahead.length - 1 ? null : lastBehind + 2;
    return { kind, ...plan, aheadAfter, ahead, path: pathOf(p, cuts, plan.steps), cuts };
  };
  const free = choice("free", follow(p, p.days.map(() => 0)));
  const best = choice("best", search(p));
  const all = choice("all", p.unlocked.map((u) => [...u]));

  const small = Math.max(WORTH_IT.rupees, WORTH_IT.share * (best.final - stay));
  const taxed = all.final >= best.final - small ? all : best;
  const extra = taxed.final - free.final;
  const pick = taxOf(all) < WORTH_IT.rupees ? all : extra > small && extra >= WORTH_IT.perTax * (taxOf(taxed) - taxOf(free)) ? taxed : free;
  const alike = (a: Choice, b: Choice) => Math.abs(taxOf(a) - taxOf(b)) < 1 && Math.abs(a.final - b.final) < 1;
  const choices = [free, best, all].filter((c) => c === pick || !alike(c, pick));
  return { days: p.days, end: p.end, stay, choices, pick: pick.kind };
}

export const taxOf = (plan: Plan): number => plan.steps.reduce((sum, step) => sum + step.tax, 0);
