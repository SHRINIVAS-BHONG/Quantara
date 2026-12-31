/**
 * Indian tax on selling equity mutual fund units. A switch between plans counts as a sale.
 *
 * Checked on 31 December 2026 for tax year 2026-27. The Budget on 1 February can change these: this is
 * the only place to update. Rates include the 4% cess, not the surcharge on incomes above ₹50 lakh.
 */
export const TAX = {
  year: "2026-27",
  long: 0.125 * 1.04,
  short: 0.2 * 1.04,
  /** Long-term gains free of tax for each person in each tax year. */
  allowance: 125_000,
  /** Units bought before this day may use their price on 31 January 2018 as their cost. */
  revaluedBefore: "2018-02-01",
};

export const plusYears = (day: string, years: number): string => {
  const [y, m, d] = day.split("-");
  return `${Number(y) + years}-${m}-${m === "02" && d === "29" ? "28" : d}`;
};

/** The year in which a tax year starts: 2026 for any day from 1 April 2026 to 31 March 2027. */
export const taxYear = (day: string): number => Number(day.slice(0, 4)) - (day.slice(5) < "04-01" ? 1 : 0);

export const yearsBetween = (from: string, to: string): number =>
  (Date.parse(to) - Date.parse(from)) / 86_400_000 / 365.25;

/** Gains are long-term once units have been held for more than a year. */
export const isLong = (bought: string, sold: string): boolean => plusYears(bought, 1) < sold;

/** ELSS units cannot be moved for three years. */
export const isLocked = (bought: string, day: string): boolean => plusYears(bought, 3) >= day;

export function taxDue(longGain: number, shortGain: number, allowance: number): number {
  // A short-term loss reduces long-term gains, never the other way round.
  const taxed = Math.max(0, longGain + Math.min(0, shortGain) - Math.max(0, allowance));
  return TAX.long * taxed + TAX.short * Math.max(0, shortGain);
}
