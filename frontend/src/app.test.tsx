import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type FundCard, type Interval, type Summary } from "./api";
import { rupees, signed, ticks } from "./format";
import { App } from "./App";
import { Check } from "./pages/Check";
import { Plan } from "./pages/Plan";
import { halves, pickingVerdict } from "./pages/Evidence";
import { commissionCost, futureValue, load } from "./project";
import { page } from "./testing";

const pdf = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("./pdf", async (real) => ({ ...(await real<typeof import("./pdf")>()), readPdf: pdf.read, warmPdf: async () => undefined }));

const span = (low: number, high: number): Interval => ({ value: (low + high) / 2, low, high });

test("rupees read the way they are said, and nothing prints a signed zero", () => {
  expect([950, 99_949, 99_950, 1_071_205, 9_999_999, 12_345_678].map(rupees)).toEqual([
    "₹950", "₹99,949", "₹1.0 lakh", "₹10.7 lakh", "₹1.00 crore", "₹1.23 crore",
  ]);
  expect([rupees(-0.2), rupees(-1500), signed(-0.0001), signed(-0.03)]).toEqual(["₹0", "−₹1,500", "0.0%", "−3.0%"]);
});

test("ticks are round and stay inside the domain", () => {
  expect(ticks(-0.031, 0.052, 4)).toEqual([-0.02, 0, 0.02, 0.04]);
});

test("the cost of commission matches the server's worked example", () => {
  const holding = { id: 1, plan: "regular" as const, value: 0, monthly: 10_000 };
  expect(futureValue(0, 10_000, 0.1, 20)).toBeCloseTo(7239867.28, 1);
  expect(commissionCost(holding, 0.012369626999261652, 0.1, 20).total).toBeCloseTo(1071205.3, 0);
  expect(commissionCost({ ...holding, plan: "direct" }, 0.0124, 0.1, 20)).toEqual({ thisYear: 0, total: 0 });
  expect(futureValue(1000, 100, 0, 2)).toBe(3400);
});

test("damaged saved holdings are ignored", () => {
  const stored = (text: string) => load({ getItem: () => text });
  expect(stored("{oops")).toEqual([]);
  expect(stored('{"a":1}')).toEqual([]);
  expect(stored('[{"id":1,"plan":"regular","value":5,"monthly":0},{"id":"x"},null]')).toHaveLength(1);
});

test("headlines follow the evidence, whichever way it goes", () => {
  expect(pickingVerdict(span(0.001, 0.02))).toContain("helped a little");
  expect(pickingVerdict(span(-0.01, 0.02))).toContain("not reliably");
  expect(pickingVerdict(span(-0.02, -0.01))).toContain("hurt");
  const year = (y: number, v: number) => ({ year: String(y), return_1y: 0, return_3y: v, skill: 0, steady: 0 });
  expect(halves([year(2010, 0.02), year(2011, 0.04), year(2012, 0), year(2013, 0.01)], "return_3y")).toEqual([
    ["2010 to 2011", 0.03], ["2012 to 2013", 0.005],
  ]);
});

const fund = { fund_id: 7, name: "Star Large Cap Fund", category: "Large cap", has_regular: true, commission: 0.01, regular_verdict: "unproven", direct_verdict: "ahead" } as FundCard;
const summary = {
  as_of: "2026-11",
  commission: { median: 0.0124, n_funds: 531, n_regular_cheaper: 0 },
  plans: { regular: { ahead: 0, judged: 331 } },
  example: { monthly: 10000, years: 20, growth: 0.1, invested: 2400000, direct: 7239867, regular: 6168662, lost: 1071205 },
} as Summary;

beforeEach(() => {
  const kept = new Map<string, string>(); // Newer Node versions shadow the browser's storage with their own.
  vi.stubGlobal("scrollTo", vi.fn(async () => undefined)); // Browsers now answer with a promise.
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("adding a fund shows its cost, and amounts never reach the server", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    asked.push(path);
    return new Response(JSON.stringify(path.startsWith("/api/summary") ? summary : { items: [fund], total: 1 }));
  }));
  render(<MemoryRouter><Check /></MemoryRouter>);
  await screen.findByText("₹10.7 lakh");

  const box = screen.getByRole("combobox", { name: "Add a fund you own" });
  fireEvent.change(box, { target: { value: "star" } });
  await screen.findByRole("option", { name: /Star Large Cap Fund/ });
  fireEvent.keyDown(box, { key: "Enter" });

  const row = (await screen.findByRole("link", { name: "Star Large Cap Fund" })).closest("tr")!;
  fireEvent.change(within(row).getByLabelText(/Value today/), { target: { value: "7,77,777" } });
  await waitFor(() => expect(within(row).getByText("1.00%")).toBeTruthy());
  expect(within(row).getByLabelText<HTMLInputElement>(/Value today/).value).toBe("7,77,777");
  expect(row.textContent).toContain("lakh");

  fireEvent.change(within(row).getByLabelText(/Plan for/), { target: { value: "direct" } });
  expect(row.textContent).toContain("Beats its index mix");
  expect(screen.getByText(/no commission is taken/)).toBeTruthy();
  expect(load()).toEqual([{ id: 7, plan: "direct", value: 777777, monthly: 5000 }]);
  expect(asked.join(" ")).not.toMatch(/777777|5000/);
});

const twin = {
  ...fund,
  growth: Array.from({ length: 14 }, (_, i) => ({ month: `20${10 + i}-01`, direct: i < 13 ? 100 : 300, regular: i < 13 ? 100 : 150, mix: null })),
};

test("a statement becomes a plan, and opening it asks the server for nothing", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 12) });
  const made = page().headings()
    .fund()
    .row("01-Jan-2019", "Purchase", { amount: "10,00,000.00", units: "10,000.000", price: "100.0000", balance: "10,000.000" })
    .row("05-Nov-2026", "Purchase - Systematic", { amount: "9,000.00", units: "45.000", price: "200.0000", balance: "10,045.000" })
    .close("10,045.000", "200.0000")
    .fund({ folio: "77", isin: "INF000000018", name: "Odd Debt Fund" })
    .row("01-Jan-2020", "Purchase", { amount: "500.00", units: "5.000", price: "100.0000", balance: "5.000" })
    .close("5.000");
  pdf.read.mockResolvedValue([made.words]);
  const planned = [{
    fund_id: 7, name: "Star Large Cap Fund", category: "Large cap", commission: 0.0124, taxed_as_equity: true,
    plans: [{ isin: "INF179K01CR2", plan: "regular", option: "growth", price: 200, priced_on: "2026-11-30", price_2018: null }],
  }];
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    asked.push(`${path} ${String(init?.body ?? "")}`);
    if (path === "/api/plans") return new Response(JSON.stringify(planned));
    if (path.startsWith("/api/funds/")) return new Response(JSON.stringify(twin));
    return new Response(JSON.stringify(summary));
  }));
  render(<MemoryRouter><App /></MemoryRouter>);
  await screen.findByText(/now works with no connection/);
  // ₹10 lakh grew to ₹30 lakh in one plan and ₹15 lakh in the other.
  expect(screen.getByText("₹15.0 lakh", { selector: "strong" })).toBeTruthy();
  const before = asked.length;
  fireEvent.change(await screen.findByLabelText("Statement file"), { target: { files: [{ arrayBuffer: async () => new ArrayBuffer(1) }] } });

  await screen.findByRole("heading", { name: /better off/ }, { timeout: 3000 });
  expect(screen.getByRole("heading", { name: "Send new money to Direct" })).toBeTruthy();
  expect(screen.getByText(/₹9,000 a month/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Now, before 31 March 2027" })).toBeTruthy();
  expect(screen.getByText(/Not an open Indian equity fund/)).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: /Only what is tax-free/ }));
  expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/no tax to pay/);
  fireEvent.click(screen.getByRole("radio", { name: /Everything as soon as possible/ }));
  expect(screen.getByText(/Set aside ₹1.1 lakh for tax on ₹10.0 lakh of gains/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Years until/), { target: { value: "3" } });
  await waitFor(() => expect(screen.getByText(/That is in 3 years/)).toBeTruthy());

  // Pointing at a year and then choosing a shorter time must not read past the end.
  const chart = screen.getByRole("group", { name: /How far ahead/ });
  fireEvent.keyDown(chart, { key: "ArrowLeft" });
  expect(chart.textContent).toMatch(/Year 2.*Tax-free only/);
  fireEvent.change(screen.getByLabelText(/Years until/), { target: { value: "1" } });
  await waitFor(() => expect(screen.getByText(/That is in 1 years?/)).toBeTruthy());
  expect(chart.textContent).not.toContain("no data");

  expect(asked).toHaveLength(before);

  // Looking at another page and coming back must not lose the plan or its settings.
  fireEvent.click(screen.getByRole("link", { name: "Quick estimate" }));
  expect(screen.queryByText(/That is in 1 year/)).toBeNull();
  fireEvent.click(screen.getByRole("link", { name: "Switch plan" }));
  expect(screen.getByText(/That is in 1 year/)).toBeTruthy();
  expect(screen.getByRole<HTMLInputElement>("radio", { name: /Everything as soon as possible/ }).checked).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /Use another statement/ }));
  expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("cheaper twin");
  expect(asked.join(" ")).not.toMatch(/INF179K01CR2|123 \/ 45|10,?00,?000/);
  vi.useRealTimers();
});

test("a locked file asks for its password", async () => {
  const { PasswordNeeded } = await vi.importActual<typeof import("./pdf")>("./pdf");
  pdf.read.mockRejectedValueOnce(new PasswordNeeded(false)).mockRejectedValueOnce(new PasswordNeeded(true));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(summary))));
  render(<MemoryRouter><Plan /></MemoryRouter>);
  fireEvent.change(await screen.findByLabelText("Statement file"), { target: { files: [{ arrayBuffer: async () => new ArrayBuffer(1) }] } });
  fireEvent.change(await screen.findByLabelText("Password for this file"), { target: { value: "wrong" } });
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect((await screen.findByRole("alert")).textContent).toBe("That password did not open the file.");
  expect(pdf.read.mock.lastCall![1]).toBe("wrong");
});

test("every page can be reached from every other by clicking the menu", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  render(<MemoryRouter><App /></MemoryRouter>);
  const titles = { "Switch plan": /cheaper twin/, "Quick estimate": /./, Evidence: /./ };
  const names = Object.keys(titles) as (keyof typeof titles)[];
  for (const from of names) {
    for (const to of names) {
      for (const name of [from, to]) {
        fireEvent.click(screen.getByRole("link", { name }));
        await waitFor(() => expect(screen.getByRole("main").textContent).toMatch(titles[name]));
        expect(screen.queryByText("This page stopped working")).toBeNull();
      }
    }
  }
  expect(window.scrollTo).toHaveBeenCalled();
});

test("a page that breaks says so, and the menu still works", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  // An answer without the parts the page needs.
  vi.stubGlobal("fetch", vi.fn(async () => new Response('{"broken":true}')));
  render(<MemoryRouter initialEntries={["/evidence"]}><App /></MemoryRouter>);
  await screen.findByRole("heading", { name: "This page stopped working" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  fireEvent.click(screen.getByRole("link", { name: "Switch plan" }));
  expect(await screen.findByRole("heading", { name: /cheaper twin/ })).toBeTruthy();
  vi.restoreAllMocks();
});
