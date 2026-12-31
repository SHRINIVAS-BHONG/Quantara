const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export const count = (n: number) => whole.format(n);
/** Fund units, which are counted to three decimals. */
export const units = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
export const percent = (n: number, digits = 0) => `${(n * 100).toFixed(digits)}%`;

/** A yearly return difference, so 0.0124 reads as "+1.2%". Never prints a signed zero. */
export function signed(value: number, digits = 1): string {
  const text = Math.abs(value * 100).toFixed(digits);
  if (Number(text) === 0) return `${text}%`;
  return `${value > 0 ? "+" : "−"}${text}%`;
}

/** Rupees the way they are said in India: thousands in full, then lakh and crore. */
export function rupees(amount: number): string {
  const size = Math.abs(amount);
  const sign = amount < 0 && Math.round(size) > 0 ? "−" : "";
  if (size >= 9_995_000) return `${sign}₹${(size / 10_000_000).toFixed(2)} crore`;
  if (size >= 99_950) return `${sign}₹${(size / 100_000).toFixed(1)} lakh`;
  return `${sign}₹${whole.format(size)}`;
}

/** For chart axes, where the values are round: "₹50 lakh", "₹1.5 crore". */
export const rupeesRound = (amount: number): string => rupees(amount).replace(/(\.\d*?)0+(?= )/, "$1").replace(/\.(?= )/, "");

export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export function month(iso: string): string {
  const [year, number] = iso.split("-").map(Number);
  return new Date(Date.UTC(year!, number! - 1, 1)).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
}

export const day = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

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

/** Today where the visitor is, not in London. */
export function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
