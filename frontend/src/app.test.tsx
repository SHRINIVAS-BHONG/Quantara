import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type FundCard, type Interval, type Summary } from "./api";
import { rupees, signed, ticks } from "./format";
import { App } from "./App";
import { Check } from "./pages/Check";
import { halves, pickingVerdict } from "./pages/Evidence";
import { commissionCost, futureValue, load } from "./project";
import { isSealed } from "./seal";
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

const planned = [{
  fund_id: 7, name: "Star Large Cap Fund", category: "Large cap", search: "starlargecapfund", commission: 0.01, taxed_as_equity: true,
  regular_verdict: "unproven", direct_verdict: "ahead",
  plans: [{ isin: "INF179K01CR2", plan: "regular", option: "growth", price: 200, priced_on: "2026-11-30", price_2018: null }],
}];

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
  document.head.querySelectorAll("meta").forEach((m) => m.remove()); // Each test starts as a freshly loaded page.
  vi.unstubAllGlobals();
});

test("adding a fund shows its cost, and neither fund nor amount reaches the server", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    asked.push(path);
    return new Response(JSON.stringify(path === "/api/plans" ? planned : summary));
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
  expect(screen.getByText(/no commission is taken/)).toBeTruthy();
  expect(load()).toEqual([{ id: 7, plan: "direct", value: 777777, monthly: 5000 }]);
  // One request for the whole list, and none that depends on what was typed.
  expect(new Set(asked)).toEqual(new Set(["/api/summary", "/api/plans"]));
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
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    asked.push(`${path} ${String(init?.body ?? "")}`);
    if (path === "/api/plans") return new Response(JSON.stringify(planned));
    if (path.startsWith("/api/funds/")) return new Response(JSON.stringify(twin));
    return new Response(JSON.stringify(summary));
  }));
  render(<MemoryRouter><App /></MemoryRouter>);
  // ₹10 lakh grew to ₹30 lakh in one plan and ₹15 lakh in the other.
  expect(await screen.findByText("₹15.0 lakh", { selector: "strong" })).toBeTruthy();
  const menu = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name }));
  const part = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Parts of your plan" })).getByRole("link", { name }));
  menu("My plan");
  await screen.findByText(/this page still works/);
  const before = asked.length;
  let sealedWhenRead = false;
  expect(isSealed()).toBe(false);
  fireEvent.change(await screen.findByLabelText("Statement file"), { target: { files: [{ arrayBuffer: async () => { sealedWhenRead = isSealed(); return new ArrayBuffer(1); } }] } });

  await screen.findByRole("heading", { name: /better off/ }, { timeout: 3000 });
  expect(sealedWhenRead).toBe(true);
  expect(screen.getByRole("heading", { name: "Send new money to Direct" })).toBeTruthy();
  expect(screen.getByText(/₹9,000 a month/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Now, before 31 March 2027" })).toBeTruthy();
  expect(screen.queryByText(/Not an open Indian equity fund/)).toBeNull();
  part("Your funds");
  expect(screen.getByText(/Not an open Indian equity fund/)).toBeTruthy();
  part("Options");
  fireEvent.click(screen.getByRole("radio", { name: /Only what is tax-free/ }));
  expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/no tax to pay/);
  fireEvent.click(screen.getByRole("radio", { name: /Everything as soon as possible/ }));
  fireEvent.click(screen.getByRole("link", { name: "See the steps for this option" }));
  expect(screen.getByText(/Set aside ₹1.1 lakh for tax on ₹10.0 lakh of gains/)).toBeTruthy();
  expect(screen.getByText(/Option in use/).textContent).toContain("Everything as soon as possible");
  fireEvent.click(screen.getByRole("link", { name: "Change the option" }));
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
  menu("My cost");
  expect(screen.queryByText(/That is in 1 year/)).toBeNull();
  // What needs the internet says why it is missing, and both ways out are there.
  menu("Funds");
  expect((await screen.findByRole("link", { name: "Open this page in a new tab" })).getAttribute("href")).toBe("/funds");
  // Every other page leads back, and none offers to start a plan that is already made.
  for (const name of ["Home", "My cost", "Funds", "Proof"]) {
    menu(name);
    expect(screen.getByText("Your plan is still open in this tab.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "See an example plan" })).toBeNull();
  }
  fireEvent.click(screen.getAllByRole("link", { name: "Back to my plan" })[0]!);
  expect(screen.getByText(/That is in 1 year/)).toBeTruthy();
  part("Options");
  expect(screen.getByRole<HTMLInputElement>("radio", { name: /Everything as soon as possible/ }).checked).toBe(true);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false); // Online, this reloads the page instead.
  part("Privacy");
  fireEvent.click(screen.getByRole("button", { name: /Close and forget/ }));
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Make your switch plan");
  expect(asked.join(" ")).not.toMatch(/INF179K01CR2|123 \/ 45|10,?00,?000/);
  vi.useRealTimers();
});

test("a locked file asks for its password", async () => {
  const { PasswordNeeded } = await vi.importActual<typeof import("./pdf")>("./pdf");
  pdf.read.mockRejectedValueOnce(new PasswordNeeded(false)).mockRejectedValueOnce(new PasswordNeeded(true));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(summary))));
  render(<MemoryRouter initialEntries={["/plan"]}><App /></MemoryRouter>);
  fireEvent.change(await screen.findByLabelText("Statement file"), { target: { files: [{ arrayBuffer: async () => new ArrayBuffer(1) }] } });
  fireEvent.change(await screen.findByLabelText("Password for this file"), { target: { value: "wrong" } });
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect((await screen.findByRole("alert")).textContent).toBe("That password did not open the file.");
  expect(pdf.read.mock.lastCall![1]).toBe("wrong");
});

const menuLink = (name: string) => within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name });
const TITLES = { Home: /cheaper twin/, "My cost": /really costing you/, "My plan": /Make your switch plan/, Funds: /Look up a fund/, Proof: /The fee is certain/ };

test("every page can be reached from every other by clicking the menu", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  render(<MemoryRouter><App /></MemoryRouter>);
  const names = Object.keys(TITLES) as (keyof typeof TITLES)[];
  for (const from of names) {
    for (const to of names) {
      for (const name of [from, to]) {
        fireEvent.click(menuLink(name));
        await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(TITLES[name]));
        expect(menuLink(name).getAttribute("aria-current")).toBe("page");
      }
    }
  }
  expect(window.scrollTo).toHaveBeenCalled();
});

test("every page says what to do next, and no link inside the site is dead", async () => {
  vi.stubGlobal("fetch", vi.fn(async (path: string) => path === "/api/summary" || path === "/api/plans"
    ? new Response(JSON.stringify(path === "/api/plans" ? planned : summary))
    : new Response("{}", { status: 503 })));
  const found = new Set<string>();
  for (const start of ["/", "/estimate", "/plan", "/funds", "/evidence", "/evidence?part=skill", "/evidence?part=winners", "/evidence?part=data"]) {
    const { container, unmount } = render(<MemoryRouter initialEntries={[start]}><App /></MemoryRouter>);
    await waitFor(() => expect(container.querySelector(".next-step a.button")).toBeTruthy());
    expect(document.title).toMatch(/ \| Quantara$/);
    container.querySelectorAll("a").forEach((a) => a.getAttribute("href")!.startsWith("/") && found.add(a.getAttribute("href")!));
    unmount();
  }
  expect(found.size).toBeGreaterThan(8);
  for (const href of [...found].filter((h) => !h.includes("example"))) {
    const { unmount } = render(<MemoryRouter initialEntries={[href]}><App /></MemoryRouter>);
    expect(screen.queryByText("There is no page here")).toBeNull();
    unmount();
  }
});

test("a fund can be carried from the home page to the cost page", async () => {
  vi.stubGlobal("fetch", vi.fn(async (path: string) =>
    new Response(JSON.stringify(path === "/api/plans" ? planned : path.startsWith("/api/funds/") ? twin : summary))));
  render(<MemoryRouter><App /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: /with my own amounts/ }));
  expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(TITLES["My cost"]);
  expect(load()).toEqual([{ id: 105758, plan: "regular", value: 0, monthly: 5000 }]);
});

test("a link to the example opens it", async () => {
  const made = page().headings().fund()
    .row("01-Jan-2019", "Purchase", { amount: "10,00,000.00", units: "10,000.000", price: "100.0000", balance: "10,000.000" })
    .close("10,000.000", "200.0000");
  pdf.read.mockResolvedValue([made.words]);
  vi.stubGlobal("fetch", vi.fn(async (path: string) => new Response(JSON.stringify(path === "/api/plans" ? planned : summary))));
  render(<MemoryRouter initialEntries={["/plan?example"]}><App /></MemoryRouter>);
  expect(await screen.findByText(/An example: a made-up investor/, {}, { timeout: 3000 })).toBeTruthy();
});

test("a page that breaks says so, and the menu still works", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  // An answer without the parts the page needs.
  vi.stubGlobal("fetch", vi.fn(async () => new Response('{"broken":true}')));
  render(<MemoryRouter initialEntries={["/evidence"]}><App /></MemoryRouter>);
  await screen.findByRole("heading", { name: "This page stopped working" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  fireEvent.click(menuLink("My plan"));
  expect(await screen.findByRole("heading", { name: TITLES["My plan"] })).toBeTruthy();
  vi.restoreAllMocks();
});
