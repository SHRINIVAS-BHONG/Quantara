// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { PlannedFund } from "./api";
import { PasswordNeeded, readPdf } from "./pdf";
import { peopleOn, replay } from "./portfolio";
import { parseStatement } from "./statement";
import { page } from "./testing";

const bytes = (path: string) => new Uint8Array(readFileSync(path)).buffer;
const buy = { amount: "1,000.00", units: "10.000", price: "100.0000" };

test("the sample PDF is read in full", async () => {
  const { from, to, schemes } = parseStatement(await readPdf(bytes("public/sample-statement.pdf")));
  expect([from, to]).toEqual(["2010-01-01", "2026-11-30"]);
  expect(schemes.map((s) => [s.isin, s.closing, s.rows.length, s.addsUp])).toEqual([
    ["INF179K01CR2", 11667.786, 183, true],
    ["INF109K01BL4", 18537.085, 3, true],
    ["INF846K01131", 4317.467, 136, true],
    ["INF879O01027", 2008.239, 70, true],
    ["INF179KB1HK0", 19.517, 2, true],
  ]);
});

test("a locked PDF asks for its password, says when it is wrong, and then opens", async () => {
  const file = bytes("src/locked-statement.pdf");
  await expect(readPdf(file)).rejects.toMatchObject({ wasWrong: false });
  await expect(readPdf(file, "guess")).rejects.toBeInstanceOf(PasswordNeeded);
  expect(parseStatement(await readPdf(file, "open sesame")).schemes[0]!.closing).toBeGreaterThan(20);
});

test.each([false, true])("rows are read under headings stacked over several lines (%s)", (stacked) => {
  const made = page().headings(stacked).fund()
    .row("01-Jan-2020", "Purchase - Systematic -", { ...buy, balance: "10.000" }).text("Instalment No 5", 75)
    .row("01-Jan-2020", "*** Stamp Duty ***", { amount: "0.05" })
    .row("05-Jan-2021", "***Address Updated***")
    .row("03-Feb-2021", "Redemption", { amount: "(600.00)", units: "(4.000)", price: "150.0000", balance: "6.000" })
    .close("6.000");
  const [scheme] = parseStatement([made.words]).schemes;
  expect(scheme).toMatchObject({
    name: "Star Fund - Regular Plan - Growth", folio: "123/45", pan: "AAAAA1111A", holder: "First Person",
    closing: 6, price: 150, pricedOn: "2026-11-30", addsUp: true,
  });
  expect(scheme!.rows.map((r) => [r.date, r.amount, r.units])).toEqual([
    ["2020-01-01", 1000, 10], ["2020-01-01", 0.05, null], ["2021-02-03", -600, -4],
  ]);
  expect(scheme!.rows[0]!.text).toContain("Instalment No 5");
});

test("a fund can run over a page, and its headings are not taken for rows", () => {
  const first = page().headings().fund().row("01-Jan-2020", "Purchase", { ...buy, balance: "10.000" });
  const second = page().right("2", 550).headings().row("01-Feb-2020", "Purchase", { ...buy, balance: "20.000" }).close("20.000");
  const [scheme] = parseStatement([first.words, second.words]).schemes;
  expect(scheme!.rows).toHaveLength(2);
  expect(scheme!.addsUp).toBe(true);
});

test("a missing row is noticed, and brackets that are only for show are not", () => {
  const read = (balance: string, units = "10.000") =>
    parseStatement([page().headings().fund().row("01-Jan-2020", "Purchase", { ...buy, units, balance }).close(balance).words]).schemes[0]!;
  expect(read("10.000").addsUp).toBe(true);
  expect(read("20.000").addsUp).toBe(false);
  expect(read("10.000", "(10.000)")).toMatchObject({ addsUp: true, rows: [{ units: 10 }] });
});

test("words printed twice for bold are read once", () => {
  const made = page().headings().fund().row("01-Jan-2020", "Purchase", { ...buy, balance: "10.000" }).close("10.000");
  const twice = [...made.words, ...made.words.map((w) => ({ ...w, x: w.x + 0.3, right: w.right + 0.3, y: w.y - 0.7 }))];
  expect(parseStatement([twice]).schemes).toEqual(parseStatement([made.words]).schemes);
});

test.each([
  [["Consolidated Account Summary"], /choose Detailed/],
  [["NSDL Consolidated Account Statement"], /demat/],
  [["Electricity bill"], /does not look like/],
  [[], /no text/],
])("the wrong file is refused with the reason: %s", (lines, reason) => {
  const made = page();
  made.words = [];
  lines.forEach((l) => made.text(l));
  expect(() => parseStatement([made.words])).toThrow(reason);
});

const funds = [
  {
    fund_id: 7, name: "Star Fund", category: "Large cap", commission: 0.01, taxed_as_equity: true,
    plans: [
      { isin: "INF179K01CR2", plan: "regular", option: "growth", price: 160, priced_on: "2026-12-30", price_2018: 90 },
      { isin: "INF179K01XQ0", plan: "direct", option: "growth", price: 170, priced_on: "2026-11-30", price_2018: 95 },
    ],
  },
  { fund_id: 8, name: "World Fund", category: "Sector & theme", commission: 0.01, taxed_as_equity: false,
    plans: [{ isin: "INF000000018", plan: "regular", option: "growth", price: 10, priced_on: "2026-11-30", price_2018: null }] },
] as PlannedFund[];
const today = "2026-12-31";

test("units are sold oldest first, with stamp duty in the cost and failed payments undone", () => {
  const made = page().headings().fund()
    .row("01-Jan-2017", "Purchase", { amount: "500.00", units: "10.000", price: "50.0000", balance: "10.000" })
    .row("01-Aug-2020", "Purchase", { ...buy, balance: "20.000" })
    .row("01-Aug-2020", "*** Stamp Duty ***", { amount: "0.50" })
    .row("01-Sep-2020", "SIP Purchase", { ...buy, units: "9.000", balance: "29.000" })
    .row("04-Sep-2020", "SIP Purchase Rejection - insufficient balance", { amount: "(1,000.00)", units: "(9.000)", balance: "20.000" })
    .row("01-Jul-2026", "Redemption", { amount: "(1,800.00)", units: "(12.000)", price: "150.0000", balance: "8.000" })
    .close("8.000");
  const [person] = peopleOn(parseStatement([made.words]), funds, today);
  const [held] = person!.positions;
  expect(held!.why).toBeNull();
  expect(held!.holding).toMatchObject({ price: 160, commission: 0.01, lockIn: false });
  expect(held!.holding!.lots).toHaveLength(1);
  expect(held!.holding!.lots[0]).toMatchObject({ date: "2020-08-01", units: 8 });
  expect(held!.holding!.lots[0]!.cost).toBeCloseTo(800.4, 6);
  // Ten units cost ₹90 each by the 2018 rule and two cost ₹100.05: 1500 - 900 + 300 - 200.10.
  expect(person!.allowanceUsed).toBe(700);
});

test("whatever cannot be planned safely says why", () => {
  const why = (build: (p: ReturnType<typeof page>) => unknown) => {
    const made = page().headings();
    build(made);
    return peopleOn(parseStatement([made.words]), funds, today)[0]!.positions[0]!.why;
  };
  const bought = { ...buy, balance: "10.000" };
  expect(why((p) => p.fund().row("01-Jan-2020", "Purchase", bought).close("10.000"))).toBeNull();
  expect(why((p) => p.fund({ opening: "5.000" }).row("01-Jan-2020", "Purchase", { ...buy, balance: "15.000" }).close("15.000"))).toMatch(/goes back to the beginning/);
  expect(why((p) => p.fund().row("01-Jan-2020", "Purchase", { ...buy, balance: "19.000" }).close("19.000"))).toMatch(/do not add up/);
  expect(why((p) => p.fund().row("01-Jan-2020", "Switch In - Merger", bought).close("10.000"))).toMatch(/merged/);
  expect(why((p) => p.fund({ isin: "INF000000018" }).row("01-Jan-2020", "Purchase", bought).close("10.000"))).toMatch(/abroad/);
  expect(why((p) => p.fund({ isin: "INF999999999" }).row("01-Jan-2020", "Purchase", bought).close("10.000"))).toMatch(/Not an open Indian equity fund/);
});

test("people sharing a statement are kept apart, and funds they have left are not listed", () => {
  const made = page().headings()
    .fund().row("01-Nov-2026", "Purchase - Systematic", { ...buy, balance: "10.000" }).close("10.000")
    .fund({ folio: "9", pan: "BBBBB2222B", holder: "Second Person", isin: "INF179K01XQ0" }).row("01-Jan-2020", "Purchase", { ...buy, balance: "10.000" }).close("10.000")
    .fund({ folio: "10", pan: "BBBBB2222B", holder: "Second Person" }).row("01-Jan-2020", "Purchase", { ...buy, balance: "10.000" })
    .row("01-Jan-2021", "Redemption", { amount: "(1,500.00)", units: "(10.000)", balance: "0.000" }).close("0.000");
  const people = peopleOn(parseStatement([made.words]), funds, today);
  expect(people.map((p) => [p.name, p.positions.map((x) => [x.plan, x.sip])])).toEqual([
    ["First Person", [["regular", 1000]]], ["Second Person", [["direct", 0]]],
  ]);
});

test("month-end instalments are not counted twice, and stopped ones not at all", () => {
  const sip = (...dates: string[]) => {
    const made = page().headings().fund();
    dates.forEach((d, i) => made.row(d, "Purchase - Systematic", { ...buy, balance: `${(i + 1) * 10}.000` }));
    return peopleOn(parseStatement([made.close(`${dates.length * 10}.000`).words]), funds, today)[0]!.positions[0]!.sip;
  };
  expect(sip("30-Sep-2026", "31-Oct-2026", "30-Nov-2026")).toBe(1000);
  expect(sip("05-Oct-2026", "20-Oct-2026", "05-Nov-2026")).toBe(2000);
  expect(sip("05-Aug-2026", "05-Sep-2026")).toBe(0);
});

test("a reversal that matches nothing is not guessed at", () => {
  const base = { isin: null, name: "", folio: "", pan: "", holder: "", opening: 0, closing: 7, price: null, pricedOn: null, addsUp: true };
  const row = (units: number, text: string) => ({ date: "2020-01-01", text, amount: units * 10, units, balance: null });
  expect(replay({ ...base, rows: [row(10, "Purchase"), row(-3, "Reversal")] }).why).not.toBeNull();
});
