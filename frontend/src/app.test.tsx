import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { parseEvents, type Backtest, type Consensus, type Interval } from "./api";
import { Whisker } from "./charts";
import { cents, chance, compact, ticks } from "./format";
import { consensusVerdict, headline } from "./pages/Evidence";
import { Forecasters } from "./pages/Forecasters";

const span = (low: number, high: number): Interval => ({ value: (low + high) / 2, low, high });

test("formats edges and never prints a signed zero", () => {
  expect(cents(0.0523)).toBe("+5.2¢");
  expect(cents(-0.03)).toBe("−3.0¢");
  expect(cents(-0.0001)).toBe("0.0¢");
  expect([compact(102.4), compact(-0.2), compact(-1720)]).toEqual(["102", "0", "−1.7K"]);
  expect([chance(0.9999), chance(0.62)]).toEqual(["over 99%", "62%"]);
});

test("ticks are round and stay inside the domain", () => {
  expect(ticks(-0.031, 0.052, 4)).toEqual([-0.02, 0, 0.02, 0.04]);
});

test("reassembles streamed events split at any byte", async () => {
  const wire = 'data: {"type":"checking","unverified":["7"]}\n\ndata: {"type":"answer","text":"a\\n\\nb","unverified":[]}\n\n';
  for (let cut = 1; cut < wire.length; cut++) {
    const got = [];
    for await (const e of parseEvents((async function* () { yield wire.slice(0, cut); yield wire.slice(cut); })())) got.push(e);
    expect(got.map((e) => e.type)).toEqual(["checking", "answer"]);
  }
});

test("headlines follow the evidence, including when it is bad", () => {
  const b = (edge: Interval, versus: Interval) =>
    ({ strategies: [{ strategy: "skill", edge, minus_profit: versus }] }) as unknown as Backtest;
  expect(headline(b(span(0.01, 0.03), span(0.01, 0.02)))).toContain("beats ranking by profit");
  expect(headline(b(span(0.01, 0.03), span(-0.01, 0.02)))).toContain("not provably better");
  expect(headline(b(span(-0.01, 0.03), span(0.01, 0.02)))).toContain("has not reliably");
  const c = (skill: Interval, market: Interval) => ({ gain_vs_recalibrated: skill, gain_vs_market: market }) as Consensus;
  expect(consensusVerdict(c(span(0.001, 0.002), span(0.001, 0.002)))).toMatch(/^Yes/);
  expect(consensusVerdict(c(span(-0.001, 0.002), span(0.001, 0.002)))).toMatch(/^Not proven/);
  expect(consensusVerdict(c(span(-0.002, -0.001), span(0.001, 0.002)))).toMatch(/^No\./);
});

test("the interval is readable without a mouse", () => {
  render(<Whisker interval={span(0.01, 0.03)} domain={[-0.1, 0.1]} label="Ada" />);
  const chart = screen.getByRole("img", { name: "Ada: +2.0¢, 95% range +1.0¢ to +3.0¢" });
  fireEvent.focus(chart);
  expect(screen.getByText("+2.0¢")).toBeTruthy();
});

test("filters go to the API, and errors are shown to the user", async () => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify({ detail: "No data yet." }), { status: 503 });
  });
  render(<MemoryRouter><Forecasters /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("Verdict"), { target: { value: "skilled" } });
  await waitFor(() => expect(urls.some((u) => u.includes("verdict=skilled"))).toBe(true));
  expect((await screen.findAllByText("No data yet.")).length).toBeGreaterThan(0);
});
