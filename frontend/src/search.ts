/** Finds funds in the list the browser already has, so what you look for is never sent. */
import type { PlannedFund } from "./api";

/** Every word has to appear, in any order. The shortest name is the closest match. */
export function findFunds(funds: PlannedFund[], text: string, limit = 8): PlannedFund[] {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  if (!words.length) return [];
  return funds
    .filter((f) => words.every((w) => f.search.includes(w)))
    .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name))
    .slice(0, limit);
}
