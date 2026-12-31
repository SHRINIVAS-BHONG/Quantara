const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

export const count = (n: number) => whole.format(n);
export const compact = (n: number) =>
  (Math.abs(n) < 1000 ? whole : short).format(n).replace(/^-0$/, "0").replace("-", "−");
export const percent = (n: number, digits = 0) => `${(n * 100).toFixed(digits)}%`;

/** A probability that never claims certainty. */
export const chance = (p: number) => (p > 0.99 ? "over 99%" : p < 0.01 ? "under 1%" : percent(p));

/** Edge is profit per share that pays 1, so 0.05 reads as "+5.0¢". */
export function cents(edge: number, digits = 1): string {
  const text = Math.abs(edge * 100).toFixed(digits);
  if (Number(text) === 0) return `${text}¢`;
  return `${edge > 0 ? "+" : "−"}${text}¢`;
}

export const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Round tick positions covering [low, high]. */
export function ticks(low: number, high: number, target = 5): number[] {
  const rough = (high - low) / target;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10]
    .map((m) => m * power)
    .reduce((a, b) => (Math.abs(Math.log(b / rough)) < Math.abs(Math.log(a / rough)) ? b : a));
  const out: number[] = [];
  for (let i = Math.ceil(low / step - 1e-9); i * step <= high + step * 1e-9; i++) {
    out.push(Number((i * step).toPrecision(12)));
  }
  return out;
}
