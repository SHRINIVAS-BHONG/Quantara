// @vitest-environment node
import { expect, test } from "vitest";
import { calendarFile, reminders } from "./calendar";
import { rupeesRound } from "./format";
import { advise, type Holding } from "./planner";
import { pieces } from "./visuals/Queue";

const holding: Holding = {
  price: 200,
  commission: 0.0124,
  lockIn: false,
  lots: [{ date: "2017-05-02", units: 1000, cost: 50_000, price2018: 90 }, { date: "2020-06-03", units: 3000, cost: 300_000 }, { date: "2026-11-05", units: 10, cost: 2100 }],
};

test("the queue shows every unit once, split where a switch stops", () => {
  const split = pieces(holding, [0.5, 1.25, 1.25]);
  expect(split.map((p) => [p.when, p.units])).toEqual([[0, 500], [1, 500], [1, 750], [null, 2250], [null, 10]]);
  expect(split.reduce((sum, p) => sum + p.worth, 0)).toBeCloseTo(4010 * 200, 6);
  // The 31 January 2018 price counts as the cost of the oldest purchase.
  expect(split[0]!.gain).toBeCloseTo(500 * (200 - 90), 6);
  expect(split.at(-1)!.gain).toBeCloseTo(-100, 6);
});

test("what the queue marks for switching is what the steps say", () => {
  const { choices, days } = advise([holding], { today: "2026-12-31", years: 5, growth: 0.1, allowanceUsed: 0 });
  for (const plan of choices) {
    for (const step of plan.steps) {
      const marked = pieces(holding, plan.cuts[0]!).filter((p) => p.when === days.indexOf(step.day));
      expect(marked.reduce((sum, p) => sum + p.units, 0)).toBeCloseTo(step.moves[0]!.units, 6);
    }
  }
});

test("reminders make a calendar file other programs accept", () => {
  const move = { holding: 0, units: 2298.554, worth: 1, gain: 1 };
  const step = (day: string) => ({ day, moves: [move], worth: 1, gain: 1, tax: 0, room: 1, filled: 1 });
  const items = reminders([step("2026-12-31"), step("2027-04-01"), step("2028-04-01")], ["Star, Large; Cap"], "2026-12-31", "2027-03-31");
  expect(items.map((r) => [r.day, r.notice])).toEqual([["2027-03-31", 14], ["2027-04-01", 0], ["2028-04-01", 0]]);
  expect(items[2]!.text).not.toContain("2,298.554"); // Too far off to be worth writing down.

  const file = calendarFile(items, "2026-12-31");
  const lines = file.split("\r\n");
  expect(Math.max(...lines.map((l) => new TextEncoder().encode(l).length))).toBeLessThanOrEqual(75);
  expect(file.replaceAll("\r\n ", "")).toContain("Star\\, Large\\; Cap: 2\\,298.554 units");
  expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(3);
  expect(file).toContain("DTSTART;VALUE=DATE:20270331\r\nDTEND;VALUE=DATE:20270401");
  expect(file).toContain("TRIGGER:-P14D");
});

test("axis amounts drop needless zeros and keep needed ones", () => {
  expect([0, 50_000, 5_000_000, 150_000, 10_000_000, 12_500_000, 1_000_000].map(rupeesRound)).toEqual([
    "₹0", "₹50,000", "₹50 lakh", "₹1.5 lakh", "₹1 crore", "₹1.25 crore", "₹10 lakh",
  ]);
});
